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
    let endpoint = args
        .aws_endpoint_url
        .clone()
        .unwrap_or_else(|| format!("https://s3.{}.amazonaws.com", args.aws_region));
    let url = format!("{}/{}", endpoint.trim_end_matches('/'), args.s3_bucket);
    let body = if args.aws_region == "us-east-1" {
        String::new()
    } else {
        format!(
            "<CreateBucketConfiguration><LocationConstraint>{}</LocationConstraint>\
             </CreateBucketConfiguration>",
            args.aws_region
        )
    };
    let mut request = Request::builder()
        .method(Method::PUT)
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
            .context("failed to sign the bucket creation")?;
    }
    let options = ClientOptions::new().with_allow_http(url.starts_with("http://"));
    let client = ReqwestConnector::default()
        .connect(&options)
        .context("failed to build the S3 client")?;
    tracing::debug!(bucket = args.s3_bucket, %url, "creating the bucket");
    let response = client
        .execute(request)
        .await
        .with_context(|| format!("failed to reach the S3 endpoint {endpoint}"))?;
    let status = response.status();
    let text = response.into_body().bytes().await.unwrap_or_default();
    let text = String::from_utf8_lossy(&text);
    if status.is_success() {
        tracing::info!(bucket = args.s3_bucket, "bucket created");
    } else if status == StatusCode::CONFLICT && text.contains("BucketAlreadyOwnedByYou") {
        tracing::debug!(bucket = args.s3_bucket, "bucket already exists");
    } else {
        bail!(
            "failed to create the bucket {}: {status}: {text}",
            args.s3_bucket
        );
    }
    Ok(())
}
