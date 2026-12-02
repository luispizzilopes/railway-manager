//! Porta de saída para a API do Railway. Lista fechada de operações: não existe
//! método genérico de execução de query.

use std::fmt;

use async_trait::async_trait;
use chrono::{DateTime, Utc};
use domain::costs::UsageAmount;
use domain::deployment::Deployment;
use domain::ids::{
    RailwayBucketId, RailwayDeploymentId, RailwayEnvironmentId, RailwayProjectId, RailwayServiceId,
    RailwayWorkspaceId,
};
use domain::logs::{LogLine, LogQuery};
use domain::power::{DeploymentRecord, StopMechanism};
use domain::state::InstanceSnapshot;
use secrecy::{ExposeSecret, SecretString};
use serde::Serialize;

/// Token Railway em memória. `Debug` não revela o valor.
#[derive(Clone)]
pub struct RailwayToken(SecretString);

impl RailwayToken {
    pub fn new(value: impl Into<String>) -> Self {
        Self(SecretString::from(value.into()))
    }

    pub fn expose(&self) -> &str {
        self.0.expose_secret()
    }
}

impl fmt::Debug for RailwayToken {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("RailwayToken([REDACTED])")
    }
}

/// Valor sensível lido ou gravado no Railway (senha, chave, variável). `Debug` não
/// revela o valor; nunca é persistido nem logado.
#[derive(Clone)]
pub struct SecretValue(SecretString);

impl SecretValue {
    pub fn new(value: impl Into<String>) -> Self {
        Self(SecretString::from(value.into()))
    }

    pub fn expose(&self) -> &str {
        self.0.expose_secret()
    }
}

impl fmt::Debug for SecretValue {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("SecretValue([REDACTED])")
    }
}

impl PartialEq for SecretValue {
    fn eq(&self, other: &Self) -> bool {
        self.expose() == other.expose()
    }
}

/// Variáveis de uma instância (nome → valor).
pub type VariableMap = std::collections::HashMap<String, SecretValue>;

/// Chaves S3 de um bucket num ambiente.
#[derive(Debug, Clone, PartialEq)]
pub struct BucketKeys {
    pub access_key_id: SecretValue,
    pub secret_access_key: SecretValue,
}

/// Resposta do reset de senha de banco.
#[derive(Debug, Clone)]
pub struct DatabaseReset {
    pub new_password: SecretValue,
    /// Cluster HA: a senha só vale depois que o progresso indicar `DONE`.
    pub in_progress: bool,
}

/// Progresso da rotação de senha num cluster HA.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RotationProgress {
    pub phase: String,
    pub error: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct RailwayBucket {
    pub id: RailwayBucketId,
    pub name: String,
}

/// Serviço de um ambiente com a imagem de origem (vazia para serviços de repositório).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct RailwayServiceImage {
    pub service_id: RailwayServiceId,
    pub service_name: String,
    pub image: Option<String>,
}

/// Classificação de falhas da integração (spec `railway-api-integration`).
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum RailwayError {
    #[error("token inválido ou sem permissão no Railway")]
    Unauthorized,
    #[error("recurso não encontrado no Railway: {0}")]
    NotFound(String),
    #[error("requisição rejeitada pelo Railway: {0}")]
    Validation(String),
    #[error("rate limit do Railway atingido; tente novamente em {retry_after_secs}s")]
    RateLimited { retry_after_secs: u64 },
    #[error("Railway indisponível: {0}")]
    Unavailable(String),
    /// Mutation enviada sem resposta conclusiva (timeout): não deve ser reenviada.
    #[error("resultado incerto: o Railway não respondeu a tempo à {0}")]
    Uncertain(String),
    #[error("erro inesperado do Railway: {0}")]
    Unknown(String),
}

impl RailwayError {
    pub fn is_auth(&self) -> bool {
        matches!(self, Self::Unauthorized)
    }
}

pub type RailwayResult<T> = Result<T, RailwayError>;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct WorkspaceInfo {
    pub id: RailwayWorkspaceId,
    pub name: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AccountInfo {
    pub name: Option<String>,
    pub email: String,
    pub workspaces: Vec<WorkspaceInfo>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct RailwayProject {
    pub id: RailwayProjectId,
    pub name: String,
    pub description: Option<String>,
    pub workspace_id: Option<RailwayWorkspaceId>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct RailwayEnvironment {
    pub id: RailwayEnvironmentId,
    pub name: String,
    pub is_ephemeral: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct RailwayService {
    pub id: RailwayServiceId,
    pub name: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RailwayProjectDetail {
    pub project: RailwayProject,
    pub environments: Vec<RailwayEnvironment>,
    pub services: Vec<RailwayService>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RailwayServiceInstance {
    pub service_id: RailwayServiceId,
    pub service_name: String,
    pub environment_id: RailwayEnvironmentId,
    pub snapshot: InstanceSnapshot,
    /// Domínios personalizados (exclui os `*.up.railway.app`).
    pub custom_domains: Vec<String>,
}

/// Quantidade de uso de um projeto, por serviço quando o Railway informa.
pub type ServiceUsage = UsageAmount<RailwayServiceId>;

/// Ciclo de cobrança atual do workspace.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct BillingPeriod {
    pub start: DateTime<Utc>,
    pub end: DateTime<Utc>,
}

/// Estado da cota exposto ao dashboard.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct RateLimitStatus {
    pub paused_until: Option<DateTime<Utc>>,
    pub remaining: Option<u64>,
    pub limit: Option<u64>,
}

#[async_trait]
pub trait RailwayGateway: Send + Sync {
    /// Valida token de conta (`me`).
    async fn me(&self, token: &RailwayToken) -> RailwayResult<AccountInfo>;

    /// Valida token de workspace (`workspace(workspaceId)`).
    async fn workspace(
        &self,
        token: &RailwayToken,
        id: &RailwayWorkspaceId,
    ) -> RailwayResult<WorkspaceInfo>;

    /// Todos os projetos não excluídos (todas as páginas) do workspace informado
    /// ou, sem workspace, os acessíveis pelo token.
    async fn list_projects(
        &self,
        token: &RailwayToken,
        workspace: Option<&RailwayWorkspaceId>,
    ) -> RailwayResult<Vec<RailwayProject>>;

    /// Projeto com ambientes e serviços; `None` se não existe ou foi excluído.
    async fn get_project(
        &self,
        token: &RailwayToken,
        id: &RailwayProjectId,
    ) -> RailwayResult<Option<RailwayProjectDetail>>;

    /// Instâncias de um ambiente (uma chamada cobre todas); `None` se o ambiente não existe.
    async fn list_service_instances(
        &self,
        token: &RailwayToken,
        environment: &RailwayEnvironmentId,
    ) -> RailwayResult<Option<Vec<RailwayServiceInstance>>>;

    async fn get_service_instance(
        &self,
        token: &RailwayToken,
        environment: &RailwayEnvironmentId,
        service: &RailwayServiceId,
    ) -> RailwayResult<Option<RailwayServiceInstance>>;

    /// Deployment a reaproveitar para iniciar: o último commit que subiu, escolhido no
    /// histórico do serviço (inclui `REMOVED`, que `latestDeployment` omite) pela regra
    /// `domain::power::restart_source`.
    async fn restart_source(
        &self,
        token: &RailwayToken,
        environment: &RailwayEnvironmentId,
        service: &RailwayServiceId,
    ) -> RailwayResult<Option<Deployment>>;

    async fn get_deployment(
        &self,
        token: &RailwayToken,
        id: &RailwayDeploymentId,
    ) -> RailwayResult<Option<Deployment>>;

    /// `deploymentRemove` ou `deploymentStop`, conforme o mecanismo. Nunca é repetida.
    async fn stop_deployment(
        &self,
        token: &RailwayToken,
        id: &RailwayDeploymentId,
        mechanism: StopMechanism,
    ) -> RailwayResult<()>;

    /// `deploymentRedeploy(usePreviousImageTag: true)`; retorna o novo deployment.
    async fn redeploy_deployment(
        &self,
        token: &RailwayToken,
        id: &RailwayDeploymentId,
    ) -> RailwayResult<Deployment>;

    /// Deployments recentes do serviço no ambiente (inclui `REMOVED`), do mais novo
    /// para o mais antigo. Somente leitura.
    async fn recent_deployments(
        &self,
        token: &RailwayToken,
        environment: &RailwayEnvironmentId,
        service: &RailwayServiceId,
        first: u32,
    ) -> RailwayResult<Vec<DeploymentRecord>>;

    /// Logs de runtime do deployment, em ordem cronológica crescente. Somente leitura.
    async fn deployment_logs(
        &self,
        token: &RailwayToken,
        id: &RailwayDeploymentId,
        query: &LogQuery,
    ) -> RailwayResult<Vec<LogLine>>;

    /// Logs de build do deployment, em ordem cronológica crescente. Somente leitura.
    async fn build_logs(
        &self,
        token: &RailwayToken,
        id: &RailwayDeploymentId,
        query: &LogQuery,
    ) -> RailwayResult<Vec<LogLine>>;

    /// Uso do ciclo de cobrança atual do projeto, por serviço. Somente leitura.
    async fn project_usage(
        &self,
        token: &RailwayToken,
        project: &RailwayProjectId,
    ) -> RailwayResult<Vec<ServiceUsage>>;

    /// Uso projetado para o fim do ciclo atual (sem divisão por serviço). Somente leitura.
    async fn project_estimated_usage(
        &self,
        token: &RailwayToken,
        project: &RailwayProjectId,
    ) -> RailwayResult<Vec<ServiceUsage>>;

    /// Início e fim do ciclo de cobrança do workspace. Somente leitura.
    async fn billing_period(
        &self,
        token: &RailwayToken,
        workspace: &RailwayWorkspaceId,
    ) -> RailwayResult<BillingPeriod>;

    fn rate_limit_status(&self) -> RateLimitStatus;

    // Rotação de segredos (change add-secret-rotation).

    /// Variáveis da instância; `unrendered` mantém as referências `${{...}}`.
    /// Somente leitura.
    async fn service_variables(
        &self,
        token: &RailwayToken,
        project: &RailwayProjectId,
        environment: &RailwayEnvironmentId,
        service: &RailwayServiceId,
        unrendered: bool,
    ) -> RailwayResult<VariableMap>;

    /// Buckets não excluídos do projeto. Somente leitura.
    async fn list_buckets(
        &self,
        token: &RailwayToken,
        project: &RailwayProjectId,
    ) -> RailwayResult<Vec<RailwayBucket>>;

    /// Serviços do ambiente com a imagem de origem. Somente leitura.
    async fn service_images(
        &self,
        token: &RailwayToken,
        environment: &RailwayEnvironmentId,
    ) -> RailwayResult<Vec<RailwayServiceImage>>;

    /// Chaves atuais do bucket no ambiente (o par mais recente); `None` se não há.
    /// Somente leitura.
    async fn bucket_keys(
        &self,
        token: &RailwayToken,
        project: &RailwayProjectId,
        environment: &RailwayEnvironmentId,
        bucket: &RailwayBucketId,
    ) -> RailwayResult<Option<BucketKeys>>;

    /// `databasePasswordReset`. Nunca é repetida.
    async fn reset_database_password(
        &self,
        token: &RailwayToken,
        environment: &RailwayEnvironmentId,
        service: &RailwayServiceId,
        database_type: &str,
    ) -> RailwayResult<DatabaseReset>;

    /// Progresso da rotação HA; `None` quando nenhuma está em andamento. Somente leitura.
    async fn database_rotation_progress(
        &self,
        token: &RailwayToken,
        environment: &RailwayEnvironmentId,
        service: &RailwayServiceId,
    ) -> RailwayResult<Option<RotationProgress>>;

    /// `bucketCredentialsReset(redeployDependents: false)`. Nunca é repetida.
    async fn reset_bucket_keys(
        &self,
        token: &RailwayToken,
        project: &RailwayProjectId,
        environment: &RailwayEnvironmentId,
        bucket: &RailwayBucketId,
    ) -> RailwayResult<BucketKeys>;

    /// `variableUpsert(skipDeploys: true)`. Nunca é repetida.
    async fn upsert_variable(
        &self,
        token: &RailwayToken,
        project: &RailwayProjectId,
        environment: &RailwayEnvironmentId,
        service: &RailwayServiceId,
        name: &str,
        value: &SecretValue,
    ) -> RailwayResult<()>;

    /// `serviceInstanceRedeploy`. Nunca é repetida.
    async fn redeploy_service_instance(
        &self,
        token: &RailwayToken,
        environment: &RailwayEnvironmentId,
        service: &RailwayServiceId,
    ) -> RailwayResult<()>;
}
