//! The object store holding the bytes of the audio files, which the database
//! only names by their `storage_key`.

use std::sync::Arc;

use anyhow::{Context, bail};
use axum::{
    body::Bytes,
    http::{Method, Request, StatusCode},
};
use object_store::{
    Attribute, Attributes, ClientOptions, ObjectStore, ObjectStoreExt, PutOptions, PutPayload,
    aws::{AmazonS3Builder, AwsAuthorizer, AwsCredential},
    client::{HttpConnector, HttpRequestBody, ReqwestConnector},
    memory::InMemory,
    path::Path,
};

use crate::config::StorageArgs;

/// The audio bucket. The store sits behind a trait object so that the
/// integration tests swap S3 for memory without making every handler generic.
#[derive(Clone, Debug)]
pub struct AudioStore {
    inner: Arc<dyn ObjectStore>,
}

impl AudioStore {
    /// The S3 bucket `args` names.
    ///
    /// # Errors
    ///
    /// Fails when the settings do not make a valid S3 client.
    pub fn s3(args: &StorageArgs) -> anyhow::Result<Self> {
        let mut builder = AmazonS3Builder::new()
            .with_bucket_name(&args.s3_bucket)
            .with_region(&args.aws_region);
        if let Some(endpoint) = &args.aws_endpoint_url {
            builder = builder
                .with_endpoint(endpoint)
                .with_allow_http(endpoint.starts_with("http://"));
        }
        builder = match (&args.aws_access_key_id, &args.aws_secret_access_key) {
            (Some(key_id), Some(secret)) => builder
                .with_access_key_id(key_id)
                .with_secret_access_key(secret),
            _ => builder.with_skip_signature(true),
        };
        let store = builder.build().context("invalid S3 settings")?;
        Ok(Self {
            inner: Arc::new(store),
        })
    }

    /// A store that keeps the files in memory, for tests.
    #[must_use]
    pub fn in_memory() -> Self {
        Self {
            inner: Arc::new(InMemory::new()),
        }
    }

    /// # Errors
    ///
    /// Fails when the store does not accept the file.
    pub async fn put(&self, key: &str, content_type: &str, bytes: Bytes) -> anyhow::Result<()> {
        let mut attributes = Attributes::new();
        attributes.insert(Attribute::ContentType, content_type.to_owned().into());
        let options = PutOptions {
            attributes,
            ..PutOptions::default()
        };
        let size = bytes.len();
        self.inner
            .put_opts(&Path::from(key), PutPayload::from(bytes), options)
            .await
            .with_context(|| format!("failed to store {key}"))?;
        tracing::debug!(key, size, "audio stored");
        Ok(())
    }

    /// # Errors
    ///
    /// Fails when the file is missing or the store does not answer.
    pub async fn get(&self, key: &str) -> anyhow::Result<Bytes> {
        let bytes = self
            .inner
            .get(&Path::from(key))
            .await
            .with_context(|| format!("failed to read {key}"))?
            .bytes()
            .await
            .with_context(|| format!("failed to read {key}"))?;
        tracing::debug!(key, size = bytes.len(), "audio read");
        Ok(bytes)
    }

    /// Deletes the files, logging the failures: a file left behind wastes
    /// space but breaks nothing, since no row names it any more.
    pub async fn delete_quietly(&self, keys: &[String]) {
        for key in keys {
            match self.inner.delete(&Path::from(key.as_str())).await {
                Ok(()) => tracing::debug!(key, "audio deleted"),
                Err(error) => tracing::warn!(key, %error, "failed to delete an audio file"),
            }
        }
    }
}

/// Creates the bucket `args` names unless it exists: `object_store` reads and
/// writes objects but has no call to create a bucket.
///
/// # Errors
///
/// Fails when the store does not answer, or the bucket exists and belongs to
/// someone else.
pub async fn ensure_bucket(args: &StorageArgs) -> anyhow::Result<()> {
    // Ceph refuses to create a bucket, even one that exists, for a user who
    // owns as many as they may: a Rook ObjectBucketClaim's user may own one.
    let (status, _) = send_to_bucket(args, Method::HEAD, String::new()).await?;
    if status.is_success() {
        tracing::debug!(bucket = args.s3_bucket, "bucket already exists");
        return Ok(());
    }
    if status != StatusCode::NOT_FOUND {
        bail!("failed to look up the bucket {}: {status}", args.s3_bucket);
    }

    let body = if args.aws_region == "us-east-1" {
        String::new()
    } else {
        format!(
            "<CreateBucketConfiguration><LocationConstraint>{}</LocationConstraint>\
             </CreateBucketConfiguration>",
            args.aws_region
        )
    };
    let (status, text) = send_to_bucket(args, Method::PUT, body).await?;
    if status.is_success() {
        tracing::info!(bucket = args.s3_bucket, "bucket created");
    } else if status == StatusCode::CONFLICT && text.contains("BucketAlreadyOwnedByYou") {
        // Another replica created it since the lookup.
        tracing::debug!(bucket = args.s3_bucket, "bucket already exists");
    } else {
        bail!(
            "failed to create the bucket {}: {status}: {text}",
            args.s3_bucket
        );
    }
    Ok(())
}

/// Sends a signed request about the bucket itself, and returns the status and
/// the body of the answer.
async fn send_to_bucket(
    args: &StorageArgs,
    method: Method,
    body: String,
) -> anyhow::Result<(StatusCode, String)> {
    let endpoint = args
        .aws_endpoint_url
        .clone()
        .unwrap_or_else(|| format!("https://s3.{}.amazonaws.com", args.aws_region));
    let url = format!("{}/{}", endpoint.trim_end_matches('/'), args.s3_bucket);
    tracing::debug!(%method, %url, "calling the S3 store");
    let mut request = Request::builder()
        .method(method)
        .uri(&url)
        .body(HttpRequestBody::from(body))
        .context("invalid S3 endpoint")?;
    if let (Some(key_id), Some(secret_key)) = (&args.aws_access_key_id, &args.aws_secret_access_key)
    {
        let credential = AwsCredential {
            key_id: key_id.clone(),
            secret_key: secret_key.clone(),
            token: None,
        };
        AwsAuthorizer::new(&credential, "s3", &args.aws_region)
            .try_authorize(&mut request, None)
            .context("failed to sign the S3 request")?;
    }
    let options = ClientOptions::new().with_allow_http(url.starts_with("http://"));
    let client = ReqwestConnector::default()
        .connect(&options)
        .context("failed to build the S3 client")?;
    let response = client
        .execute(request)
        .await
        .with_context(|| format!("failed to reach the S3 endpoint {endpoint}"))?;
    let status = response.status();
    let text = response.into_body().bytes().await.unwrap_or_default();
    Ok((status, String::from_utf8_lossy(&text).into_owned()))
}

#[cfg(test)]
mod tests {
    use axum::{Router, routing::head};
    use tokio::net::TcpListener;

    use super::*;

    /// A store that answers `lookup` to a HEAD of the bucket and `creation` to
    /// a PUT.
    async fn store_answering(lookup: StatusCode, creation: StatusCode) -> StorageArgs {
        let router = Router::new().route(
            "/audio",
            head(move || async move { lookup }).put(move || async move { creation }),
        );
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        tokio::spawn(async move { axum::serve(listener, router).await });
        StorageArgs {
            s3_bucket: "audio".to_owned(),
            aws_region: "us-east-1".to_owned(),
            aws_endpoint_url: Some(format!("http://{address}")),
            aws_access_key_id: None,
            aws_secret_access_key: None,
        }
    }

    #[tokio::test]
    async fn accepts_an_existing_bucket_it_may_not_create() {
        let args = store_answering(StatusCode::OK, StatusCode::BAD_REQUEST).await;

        let result = ensure_bucket(&args).await;

        assert!(result.is_ok(), "{result:?}");
    }

    #[tokio::test]
    async fn creates_a_missing_bucket() {
        let args = store_answering(StatusCode::NOT_FOUND, StatusCode::OK).await;

        let result = ensure_bucket(&args).await;

        assert!(result.is_ok(), "{result:?}");
    }

    #[tokio::test]
    async fn fails_when_a_missing_bucket_cannot_be_created() {
        let args = store_answering(StatusCode::NOT_FOUND, StatusCode::BAD_REQUEST).await;

        let result = ensure_bucket(&args).await;

        assert!(result.is_err());
    }

    #[tokio::test]
    async fn fails_when_the_bucket_is_closed_to_it() {
        let args = store_answering(StatusCode::FORBIDDEN, StatusCode::OK).await;

        let result = ensure_bucket(&args).await;

        assert!(result.is_err());
    }
}
