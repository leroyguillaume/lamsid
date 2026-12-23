{{- define "lamsid.fullname" -}}
{{- if .Values.global.fullnameOverride -}}
{{- .Values.global.fullnameOverride | trunc 63 | trimSuffix "-" -}}
{{- else if contains .Chart.Name .Release.Name -}}
{{- .Release.Name | trunc 63 | trimSuffix "-" -}}
{{- else -}}
{{- printf "%s-%s" .Release.Name .Chart.Name | trunc 63 | trimSuffix "-" -}}
{{- end -}}
{{- end -}}

{{- define "lamsid.componentName" -}}
{{- printf "%s-%s" (include "lamsid.fullname" .root | trunc 56 | trimSuffix "-") .component -}}
{{- end -}}

{{/*
A component's values: `global` deep-merged with the component's own block, which
wins. Takes (dict "root" $ "component" "api"); use with `fromYaml`.
*/}}
{{- define "lamsid.values" -}}
{{- $component := index .root.Values .component -}}
{{- toYaml (mergeOverwrite (deepCopy .root.Values.global) (deepCopy $component)) -}}
{{- end -}}

{{- define "lamsid.selectorLabels" -}}
app.kubernetes.io/name: {{ .root.Chart.Name }}
app.kubernetes.io/instance: {{ .root.Release.Name }}
app.kubernetes.io/component: {{ .component }}
{{- end -}}

{{- define "lamsid.labels" -}}
helm.sh/chart: {{ printf "%s-%s" .root.Chart.Name .root.Chart.Version | replace "+" "_" | trunc 63 | trimSuffix "-" }}
app.kubernetes.io/name: {{ .root.Chart.Name }}
app.kubernetes.io/instance: {{ .root.Release.Name }}
{{- with .component }}
app.kubernetes.io/component: {{ . }}
{{- end }}
app.kubernetes.io/version: {{ .root.Chart.AppVersion | quote }}
app.kubernetes.io/managed-by: {{ .root.Release.Service }}
app.kubernetes.io/part-of: lamsid
{{- end -}}

{{- define "lamsid.serviceAccountName" -}}
{{- if .values.serviceAccount.create -}}
{{- default (include "lamsid.componentName" .) .values.serviceAccount.name -}}
{{- else -}}
{{- default "default" .values.serviceAccount.name -}}
{{- end -}}
{{- end -}}

{{- define "lamsid.image" -}}
{{- printf "%s:%s" .values.image.repository (.values.image.tag | default .root.Chart.AppVersion | toString) -}}
{{- end -}}

{{/*
Name of the Secret holding one of the API's credentials: the existing one, else
the one the chart generates. Takes (dict "root" $ "existing" <existingSecret>
"suffix" "database").
*/}}
{{- define "lamsid.api.secretName" -}}
{{- with .existing.name -}}
{{- . -}}
{{- else -}}
{{- printf "%s-%s" (include "lamsid.componentName" (dict "root" .root "component" "api")) .suffix -}}
{{- end -}}
{{- end -}}

{{/*
Key to read in that Secret. Takes (dict "existing" <existingSecret>
"generated" "DATABASE_URL"), `generated` being the key the chart writes.
*/}}
{{- define "lamsid.api.secretKey" -}}
{{- if .existing.name -}}
{{- .existing.key -}}
{{- else -}}
{{- .generated -}}
{{- end -}}
{{- end -}}

{{- define "lamsid.api.s3GenerateSecret" -}}
{{- $s3 := .Values.api.s3 -}}
{{- if and (not $s3.existingSecret.name) (or $s3.accessKeyId $s3.secretAccessKey) -}}true{{- end -}}
{{- end -}}

{{- define "lamsid.api.superAdminGenerateSecret" -}}
{{- if and .Values.api.superAdmin.email (not .Values.api.superAdmin.existingSecret.name) -}}true{{- end -}}
{{- end -}}

{{- define "lamsid.api.oidcGenerateSecret" -}}
{{- if and .Values.api.oidc.enabled (not .Values.api.oidc.existingSecret.name) -}}true{{- end -}}
{{- end -}}

{{- define "lamsid.api.caCertsEnabled" -}}
{{- if or .Values.api.caCerts.inline .Values.api.caCerts.existing.name -}}true{{- end -}}
{{- end -}}

{{- define "lamsid.api.caCertsValidate" -}}
{{- if and .Values.api.caCerts.existing.name (not (has .Values.api.caCerts.existing.kind (list "ConfigMap" "Secret"))) -}}
{{- fail (printf "api.caCerts.existing.kind must be ConfigMap or Secret, got %q" .Values.api.caCerts.existing.kind) -}}
{{- end -}}
{{- end -}}

{{- define "lamsid.api.caCertsFromConfigMap" -}}
{{- if and .Values.api.caCerts.existing.name (eq .Values.api.caCerts.existing.kind "ConfigMap") -}}true{{- end -}}
{{- end -}}

{{- define "lamsid.api.caCertsGenerateSecret" -}}
{{- if and .Values.api.caCerts.inline (not .Values.api.caCerts.existing.name) -}}true{{- end -}}
{{- end -}}

{{- define "lamsid.api.caCertsSecretName" -}}
{{- with .Values.api.caCerts.existing.name -}}
{{- . -}}
{{- else -}}
{{- printf "%s-ca-certs" (include "lamsid.componentName" (dict "root" . "component" "api")) -}}
{{- end -}}
{{- end -}}

{{- define "lamsid.api.caCertsKey" -}}
{{- if .Values.api.caCerts.existing.name -}}
{{- .Values.api.caCerts.existing.key -}}
{{- else -}}
ca-certificates.crt
{{- end -}}
{{- end -}}

{{- define "lamsid.api.caCertsPath" -}}
{{- printf "/etc/lamsid/ca-certs/%s" (include "lamsid.api.caCertsKey" .) -}}
{{- end -}}
