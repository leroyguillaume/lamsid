# lamsid

![Version: 0.3.0](https://img.shields.io/badge/Version-0.3.0-informational?style=flat-square) ![Type: application](https://img.shields.io/badge/Type-application-informational?style=flat-square) ![AppVersion: 0.2.0](https://img.shields.io/badge/AppVersion-0.2.0-informational?style=flat-square)

Lamsid, a web app to learn Arabic and Islam course by course. Deploys the API and the web app against an external PostgreSQL database, S3 store and SMTP server.

The chart runs the API and the web app as two Deployments, each with its own Service and
ServiceAccount, and routes traffic to the web app through an optional Ingress or Gateway API
HTTPRoute. PostgreSQL, the S3 store and the SMTP server are not part of it.

The install commands are in the
[Lamsid README](https://github.com/leroyguillaume/lamsid#deployment-on-kubernetes), and the
application's design in its
[ARCHITECTURE.md](https://github.com/leroyguillaume/lamsid/blob/main/ARCHITECTURE.md).

## Configuration

- `api.database`, `api.mail.from` and `api.mail`'s SMTP URL are required. Each secret comes either
  inline, stored in a Secret the chart generates, or from a Secret you manage
  (`existingSecret.name`, and its key when the entry is named differently).
- Connect to PostgreSQL with `sslmode=verify-full`, in the connection string or, when a Secret you do
  not write holds it, through `PGSSLMODE` in `api.extraEnv`. `api.caCerts` takes the server's CA when
  it is private. With a CloudNativePG cluster named `lamsid-db`:

  ```yaml
  api:
    database:
      existingSecret:
        name: lamsid-db-app
        key: uri
    caCerts:
      existing:
        kind: Secret
        name: lamsid-db-ca
        key: ca.crt
    extraEnv:
      - name: PGSSLMODE
        value: verify-full
  ```

- The pods roll when a Secret the chart generates changes. After a change to one you manage, restart
  the API yourself: it reads its configuration once, at start-up.
- Values under `global` apply to both components. Each can be overridden for one component by
  setting the same key under `api` or `web`, e.g. `api.replicaCount`; a list replaces the global one.
- Both containers run as UID 65532 with a read-only root filesystem. The web app mounts an
  `emptyDir` volume on `/tmp`, where its entrypoint renders the nginx server block and nginx keeps
  its pid and temporary files.

## Values

| Key | Type | Default | Description |
|-----|------|---------|-------------|
| api | object | See its keys below. | The HTTP API (`lamsid-api`). It owns the database schema and applies its migrations on start-up. |
| api.caCerts | object | `{"existing":{"key":"ca-certificates.crt","kind":"ConfigMap","name":null},"inline":null}` | Extra CA certificates to trust for PostgreSQL, the S3 store, the SMTP server and the OpenID Connect provider, on top of the public roots of the image; supply only your private CA. |
| api.caCerts.existing | object | `{"key":"ca-certificates.crt","kind":"ConfigMap","name":null}` | Mount the PEM bundle from a resource you already manage, instead of `inline`. |
| api.caCerts.existing.key | string | `"ca-certificates.crt"` | Key in the resource holding the PEM bundle (also the mounted file name). |
| api.caCerts.existing.kind | string | `"ConfigMap"` | Kind of the resource: `ConfigMap` or `Secret`. |
| api.caCerts.existing.name | string | `nil` | Name of the resource. Set → mounts from it instead of generating a Secret from `inline`. |
| api.caCerts.inline | string | `nil` | Inline PEM bundle. Stored in a Secret and mounted. Ignored when `existing.name` is set. |
| api.database | object | `{"existingSecret":{"key":"DATABASE_URL","name":null},"maxConnections":10,"url":null}` | PostgreSQL connection, version 18 or later. The database is external: the chart only hands its URL to the API. |
| api.database.existingSecret | object | `{"key":"DATABASE_URL","name":null}` | Read the connection string from a Secret you manage instead of `url`. |
| api.database.existingSecret.key | string | `"DATABASE_URL"` | Key in that Secret holding the connection string, e.g. `uri` in the Secret CloudNativePG generates. |
| api.database.existingSecret.name | string | `nil` | Name of the Secret. Set → takes precedence over `url`. |
| api.database.maxConnections | int | `10` | Size of the connection pool of each replica (`DB_MAX_CONNECTIONS`); the database must accept `replicaCount` times this many connections. |
| api.database.url | string | `nil` | Connection string, e.g. `postgres://user:password@host:5432/lamsid?sslmode=verify-full`. Stored in a generated Secret. Ignored when `existingSecret.name` is set. Without `sslmode`, the server's certificate is not checked and the connection may be unencrypted. |
| api.image | object | `{"repository":"ghcr.io/leroyguillaume/lamsid-api"}` | Image of the API. |
| api.image.repository | string | `"ghcr.io/leroyguillaume/lamsid-api"` | Image repository of the API. |
| api.insecureCookies | bool | `false` | Set the cookies without `Secure` (`INSECURE_COOKIES`), for browsers that reach the web app over plain HTTP. Leave it `false` when it is served over HTTPS. |
| api.livenessProbe | object | `{"httpGet":{"path":"/docs"}}` | Probe restarting a container that stops answering. |
| api.livenessProbe.httpGet | object | `{"path":"/docs"}` | HTTP request the probe sends. |
| api.livenessProbe.httpGet.path | string | `"/docs"` | A page the API serves without its database: `/healthz` fails with the database, and restarting the pods would not bring it back. |
| api.log | object | `{"filter":"info","format":"text"}` | Logging of the API. |
| api.log.filter | string | `"info"` | `tracing` filter directive (`LOG_FILTER`), e.g. `info,lamsid_api=debug`. |
| api.log.format | string | `"text"` | Log format (`LOG_FORMAT`): `text` or `json`. |
| api.mail | object | `{"existingSecret":{"key":"SMTP_URL","name":null},"from":null,"smtpUrl":null}` | Emails the API sends: the verification codes of new accounts. |
| api.mail.existingSecret | object | `{"key":"SMTP_URL","name":null}` | Read the SMTP URL from a Secret you manage instead of `smtpUrl`. |
| api.mail.existingSecret.key | string | `"SMTP_URL"` | Key in that Secret holding the SMTP URL. |
| api.mail.existingSecret.name | string | `nil` | Name of the Secret. Set → takes precedence over `smtpUrl`. |
| api.mail.from | string | `nil` | Sender (`MAIL_FROM`), e.g. `Lamsid <no-reply@example.org>`. Required. |
| api.mail.smtpUrl | string | `nil` | SMTP server, e.g. `smtps://user:password@host:465`, or `smtp://user:password@host:587?tls=required` for STARTTLS. Stored in a generated Secret. Ignored when `existingSecret.name` is set. |
| api.oidc | object | `{"clientId":null,"clientSecret":null,"enabled":false,"existingSecret":{"key":"OIDC_CLIENT_SECRET","name":null},"issuerUrl":null,"providerName":null,"redirectUrl":null}` | OpenID Connect provider users can sign in with, beside their password. It is trusted with accounts: connect only one that really verifies emails. |
| api.oidc.clientId | string | `nil` | Client id registered at the provider (`OIDC_CLIENT_ID`). |
| api.oidc.clientSecret | string | `nil` | Client secret registered at the provider. Stored in a generated Secret. Ignored when `existingSecret.name` is set. |
| api.oidc.enabled | bool | `false` | Offer the provider on the sign-in page. `true` → every key below is required. |
| api.oidc.existingSecret | object | `{"key":"OIDC_CLIENT_SECRET","name":null}` | Read the client secret from a Secret you manage instead of `clientSecret`. |
| api.oidc.existingSecret.key | string | `"OIDC_CLIENT_SECRET"` | Key in that Secret holding the client secret. |
| api.oidc.existingSecret.name | string | `nil` | Name of the Secret. Set → takes precedence over `clientSecret`. |
| api.oidc.issuerUrl | string | `nil` | Issuer (`OIDC_ISSUER_URL`), exactly as its discovery document names it; browsers and the API pods must both reach it at this URL. |
| api.oidc.providerName | string | `nil` | Name of the provider on the sign-in button (`OIDC_PROVIDER_NAME`). |
| api.oidc.redirectUrl | string | `nil` | `/oidc/callback` on the web app's public origin (`OIDC_REDIRECT_URL`), e.g. `https://lamsid.example.org/oidc/callback`; register the same URL at the provider. |
| api.resources | object | `{"limits":{"ephemeral-storage":"256Mi","memory":"256Mi"},"requests":{"cpu":"50m","ephemeral-storage":"64Mi","memory":"64Mi"}}` | Resources of the API container. Hashing a password takes about 19 MiB, once per concurrent sign-in, and an audio upload is held in memory, up to 10 MiB. |
| api.resources.limits | object | `{"ephemeral-storage":"256Mi","memory":"256Mi"}` | Resource caps; CPU is deliberately left unlimited. |
| api.resources.limits.ephemeral-storage | string | `"256Mi"` | Ephemeral storage cap. |
| api.resources.limits.memory | string | `"256Mi"` | Memory cap. |
| api.resources.requests | object | `{"cpu":"50m","ephemeral-storage":"64Mi","memory":"64Mi"}` | Resources reserved for the container. |
| api.resources.requests.cpu | string | `"50m"` | CPU reserved. |
| api.resources.requests.ephemeral-storage | string | `"64Mi"` | Ephemeral storage reserved. |
| api.resources.requests.memory | string | `"64Mi"` | Memory reserved. |
| api.s3 | object | `{"accessKeyId":null,"bucket":"lamsid-audio","endpointUrl":null,"existingSecret":{"accessKeyIdKey":"AWS_ACCESS_KEY_ID","name":null,"secretAccessKeyKey":"AWS_SECRET_ACCESS_KEY"},"region":"us-east-1","secretAccessKey":null}` | S3 store of the audio files. It is external; the API creates the bucket on start-up when it is missing. |
| api.s3.accessKeyId | string | `nil` | Access key id. Stored in a generated Secret. Ignored when `existingSecret.name` is set. Without credentials, the requests are unsigned. |
| api.s3.bucket | string | `"lamsid-audio"` | Bucket of the audio files (`S3_BUCKET`). |
| api.s3.endpointUrl | string | `nil` | Endpoint of a store other than AWS (`AWS_ENDPOINT_URL`), e.g. `http://seaweedfs:8333`; an `http://` URL allows plain HTTP. Unset → AWS. |
| api.s3.existingSecret | object | `{"accessKeyIdKey":"AWS_ACCESS_KEY_ID","name":null,"secretAccessKeyKey":"AWS_SECRET_ACCESS_KEY"}` | Read both credentials from a Secret you manage instead of `accessKeyId` and `secretAccessKey`. |
| api.s3.existingSecret.accessKeyIdKey | string | `"AWS_ACCESS_KEY_ID"` | Key in that Secret holding the access key id. |
| api.s3.existingSecret.name | string | `nil` | Name of the Secret. Set → takes precedence over the inline credentials. |
| api.s3.existingSecret.secretAccessKeyKey | string | `"AWS_SECRET_ACCESS_KEY"` | Key in that Secret holding the secret access key. |
| api.s3.region | string | `"us-east-1"` | Region of the bucket (`AWS_REGION`). |
| api.s3.secretAccessKey | string | `nil` | Secret access key. Stored in a generated Secret. Ignored when `existingSecret.name` is set. |
| api.service | object | `{"port":3000}` | Service in front of the API, reached by the web app. |
| api.service.port | int | `3000` | Port of the Service. |
| api.serviceAccount | object | `{"name":null}` | ServiceAccount of the API. |
| api.serviceAccount.name | string | `nil` | Name of the ServiceAccount. Unset → `<fullname>-api`. |
| api.superAdmin | object | `{"email":null,"existingSecret":{"key":"LAMSID_SUPER_ADMIN_PASSWORD","name":null},"password":null}` | Super admin account, created or promoted on every start-up, its password reset each time. |
| api.superAdmin.email | string | `nil` | Email of the account (`LAMSID_SUPER_ADMIN_EMAIL`). Unset → the accounts are left as they are. |
| api.superAdmin.existingSecret | object | `{"key":"LAMSID_SUPER_ADMIN_PASSWORD","name":null}` | Read the password from a Secret you manage instead of `password`. |
| api.superAdmin.existingSecret.key | string | `"LAMSID_SUPER_ADMIN_PASSWORD"` | Key in that Secret holding the password. |
| api.superAdmin.existingSecret.name | string | `nil` | Name of the Secret. Set → takes precedence over `password`. |
| api.superAdmin.password | string | `nil` | Password of the account, at least 8 characters. Stored in a generated Secret. Ignored when `existingSecret.name` is set. |
| global | object | See its keys below. | Values shared by the `api` and `web` components. Any key below but `fullnameOverride` can be overridden for one component by setting it under `api:` or `web:`, e.g. `api.replicaCount`. |
| global.affinity | object | `{}` | Affinity rules of the pods. |
| global.extraEnv | list | `[]` | Extra environment variables added to the containers. |
| global.extraVolumeMounts | list | `[]` | Extra volume mounts added to the containers. |
| global.extraVolumes | list | `[]` | Extra volumes added to the pods. |
| global.fullnameOverride | string | `nil` | Overrides the name the chart's objects are prefixed with. Unset → `<release>-lamsid`, or `<release>` when the release name already contains `lamsid`. |
| global.image | object | `{"pullPolicy":"IfNotPresent","tag":null}` | Container image settings; each component sets its own `image.repository`. |
| global.image.pullPolicy | string | `"IfNotPresent"` | Kubernetes image pull policy. |
| global.image.tag | string | `nil` | Image tag. Unset → the chart's `appVersion`, so both images match the application release the chart was made for. |
| global.imagePullSecrets | list | `[]` | Secrets used to pull the images, as `- name: <secret>`. |
| global.livenessProbe | object | `{"failureThreshold":3,"httpGet":{"path":"/healthz","port":"http"},"periodSeconds":10}` | Probe restarting a container that stops answering. |
| global.livenessProbe.failureThreshold | int | `3` | Failed probes tolerated before the container is restarted. |
| global.livenessProbe.httpGet | object | `{"path":"/healthz","port":"http"}` | HTTP request the probe sends. |
| global.livenessProbe.httpGet.path | string | `"/healthz"` | Path of the health endpoint. |
| global.livenessProbe.httpGet.port | string | `"http"` | Named container port probed. |
| global.livenessProbe.periodSeconds | int | `10` | Seconds between two probes. |
| global.nodeSelector | object | `{}` | Node labels the pods must run on. |
| global.podAnnotations | object | `{}` | Annotations added to every pod. |
| global.podLabels | object | `{}` | Labels added to every pod. |
| global.podSecurityContext | object | `{"fsGroup":65532,"runAsGroup":65532,"runAsNonRoot":true,"runAsUser":65532,"seccompProfile":{"type":"RuntimeDefault"}}` | Pod-level security context; loosening it breaks the restricted Pod Security Standard. |
| global.podSecurityContext.fsGroup | int | `65532` | GID that owns the mounted volumes. |
| global.podSecurityContext.runAsGroup | int | `65532` | Primary GID the containers run as. |
| global.podSecurityContext.runAsNonRoot | bool | `true` | Refuse to start a container whose image runs as UID 0. |
| global.podSecurityContext.runAsUser | int | `65532` | UID the containers run as: the `nonroot` user both images are built with. |
| global.podSecurityContext.seccompProfile | object | `{"type":"RuntimeDefault"}` | Seccomp profile applied to the pods. |
| global.podSecurityContext.seccompProfile.type | string | `"RuntimeDefault"` | Seccomp profile type. |
| global.readinessProbe | object | `{"failureThreshold":3,"httpGet":{"path":"/healthz","port":"http"},"periodSeconds":5}` | Probe taking a pod out of its Service while it does not answer. |
| global.readinessProbe.failureThreshold | int | `3` | Failed probes tolerated before the pod is marked unready. |
| global.readinessProbe.httpGet | object | `{"path":"/healthz","port":"http"}` | HTTP request the probe sends. |
| global.readinessProbe.httpGet.path | string | `"/healthz"` | Path of the health endpoint. |
| global.readinessProbe.httpGet.port | string | `"http"` | Named container port probed. |
| global.readinessProbe.periodSeconds | int | `5` | Seconds between two probes. |
| global.replicaCount | int | `1` | Number of pods per component. The API is stateless and migrates the database under a lock, so it can run several replicas. |
| global.revisionHistoryLimit | int | `0` | Number of old ReplicaSets each Deployment keeps for rollback. |
| global.securityContext | object | `{"allowPrivilegeEscalation":false,"capabilities":{"drop":["ALL"]},"readOnlyRootFilesystem":true}` | Container-level security context; loosening it breaks the restricted Pod Security Standard. |
| global.securityContext.allowPrivilegeEscalation | bool | `false` | Forbid gaining more privileges than the parent process. |
| global.securityContext.capabilities | object | `{"drop":["ALL"]}` | Linux capabilities. |
| global.securityContext.capabilities.drop | list | `["ALL"]` | Capabilities removed from the containers. |
| global.securityContext.readOnlyRootFilesystem | bool | `true` | Mount the image read-only; the web app gets an `emptyDir` volume on `/tmp`, where nginx writes. |
| global.service | object | `{"type":"ClusterIP"}` | Service settings; each component sets its own `service.port`. |
| global.service.type | string | `"ClusterIP"` | Kubernetes Service type. |
| global.serviceAccount | object | `{"annotations":{},"create":true}` | ServiceAccount settings; each component gets its own ServiceAccount. |
| global.serviceAccount.annotations | object | `{}` | Annotations added to the ServiceAccounts. |
| global.serviceAccount.create | bool | `true` | Create a ServiceAccount per component. `false` → pods use `serviceAccount.name`, or the namespace's `default`. |
| global.shutdownDelaySeconds | int | `5` | Seconds a stopping pod keeps serving, for its Service to stop sending it requests first: without them, every rollout drops some. `0` → stops at once. |
| global.startupProbe | object | `{"failureThreshold":60,"httpGet":{"path":"/healthz","port":"http"},"periodSeconds":2}` | Probe holding back liveness and readiness until the server answers; the API applies its migrations first. |
| global.startupProbe.failureThreshold | int | `60` | Failed probes tolerated before the container is restarted. |
| global.startupProbe.httpGet | object | `{"path":"/healthz","port":"http"}` | HTTP request the probe sends. |
| global.startupProbe.httpGet.path | string | `"/healthz"` | Path of the health endpoint. |
| global.startupProbe.httpGet.port | string | `"http"` | Named container port probed. |
| global.startupProbe.periodSeconds | int | `2` | Seconds between two probes. |
| global.tolerations | list | `[]` | Tolerations of the pods. |
| httpRoute | object | See its keys below. | Gateway API HTTPRoute routing every path to the web Service. The chart only creates the route; the Gateway is managed outside it. |
| httpRoute.annotations | object | `{}` | Annotations of the HTTPRoute. |
| httpRoute.enabled | bool | `false` | Create the HTTPRoute. |
| httpRoute.gateway | object | `{"name":null,"namespace":null,"sectionName":null}` | Gateway the route attaches to. |
| httpRoute.gateway.name | string | `nil` | Name of the Gateway. Required when the HTTPRoute is enabled. |
| httpRoute.gateway.namespace | string | `nil` | Namespace of the Gateway. Unset → the release namespace. |
| httpRoute.gateway.sectionName | string | `nil` | Listener of the Gateway to attach to. Unset → every listener that accepts the route. |
| httpRoute.hostnames | list | `[]` | Host names matched, e.g. `- lamsid.example.com`. Empty → the Gateway listener's host names. |
| ingress | object | See its keys below. | Ingress routing every path to the web Service. Put TLS in front of it: browsers keep the session cookie only over HTTPS, unless `api.insecureCookies` is `true`, and they only install a Progressive Web App served over HTTPS. |
| ingress.annotations | object | `{}` | Annotations of the Ingress, e.g. for cert-manager. A controller that limits the size of requests must accept the 10304 KiB of an audio upload: 10 MiB and its multipart envelope. |
| ingress.className | string | `nil` | IngressClass of the Ingress. Unset → the cluster's default class. |
| ingress.enabled | bool | `false` | Create the Ingress. |
| ingress.hosts | list | `[]` | Host names served, e.g. `- lamsid.example.com`. Empty → every host. |
| ingress.tls | list | `[]` | TLS settings, as `- secretName: <secret>` with its `hosts`. |
| web | object | See its keys below. | The web (`lamsid-web`): nginx serving the front end and proxying `/api/` to the API Service. |
| web.image | object | `{"repository":"ghcr.io/leroyguillaume/lamsid-web"}` | Image of the web app. |
| web.image.repository | string | `"ghcr.io/leroyguillaume/lamsid-web"` | Image repository of the web app. |
| web.resources | object | `{"limits":{"ephemeral-storage":"256Mi","memory":"128Mi"},"requests":{"cpu":"10m","ephemeral-storage":"64Mi","memory":"32Mi"}}` | Resources of the web container. Its `emptyDir` volumes count against the ephemeral storage. |
| web.resources.limits | object | `{"ephemeral-storage":"256Mi","memory":"128Mi"}` | Resource caps; CPU is deliberately left unlimited. |
| web.resources.limits.ephemeral-storage | string | `"256Mi"` | Ephemeral storage cap. |
| web.resources.limits.memory | string | `"128Mi"` | Memory cap. |
| web.resources.requests | object | `{"cpu":"10m","ephemeral-storage":"64Mi","memory":"32Mi"}` | Resources reserved for the container. |
| web.resources.requests.cpu | string | `"10m"` | CPU reserved. |
| web.resources.requests.ephemeral-storage | string | `"64Mi"` | Ephemeral storage reserved. |
| web.resources.requests.memory | string | `"32Mi"` | Memory reserved. |
| web.service | object | `{"port":8080}` | Service in front of the web app, the one the Ingress and the HTTPRoute point at. |
| web.service.port | int | `8080` | Port of the Service. |
| web.serviceAccount | object | `{"name":null}` | ServiceAccount of the web app. |
| web.serviceAccount.name | string | `nil` | Name of the ServiceAccount. Unset → `<fullname>-web`. |
