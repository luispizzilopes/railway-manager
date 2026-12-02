//! Operações GraphQL do Railway, geradas em tempo de compilação por `graphql_client`
//! a partir de `graphql/*.graphql` e validadas contra `graphql/railway.schema.json`.
//! Um campo ou argumento inexistente no schema faz o build falhar (ADR-002).

#![allow(clippy::all, non_camel_case_types)]

use graphql_client::GraphQLQuery;

/// Escalar `DateTime` do Railway (ISO 8601); só verificamos presença.
pub type DateTime = String;

/// Escalar `DeploymentMeta` (JSON livre: `reason`, `commitHash`, …).
pub type DeploymentMeta = serde_json::Value;

/// Escalar `EnvironmentVariables` (nome → valor). `Debug` não revela os valores.
#[derive(Clone, Default, serde::Deserialize)]
#[serde(transparent)]
pub struct EnvironmentVariables(pub std::collections::HashMap<String, String>);

impl std::fmt::Debug for EnvironmentVariables {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_list().entries(self.0.keys()).finish()
    }
}

#[derive(GraphQLQuery)]
#[graphql(
    schema_path = "graphql/railway.schema.json",
    query_path = "graphql/me.graphql",
    response_derives = "Debug, Clone",
    variables_derives = "Debug, Clone"
)]
pub struct Me;

#[derive(GraphQLQuery)]
#[graphql(
    schema_path = "graphql/railway.schema.json",
    query_path = "graphql/workspace.graphql",
    response_derives = "Debug, Clone",
    variables_derives = "Debug, Clone"
)]
pub struct Workspace;

#[derive(GraphQLQuery)]
#[graphql(
    schema_path = "graphql/railway.schema.json",
    query_path = "graphql/projects.graphql",
    response_derives = "Debug, Clone",
    variables_derives = "Debug, Clone"
)]
pub struct Projects;

#[derive(GraphQLQuery)]
#[graphql(
    schema_path = "graphql/railway.schema.json",
    query_path = "graphql/project.graphql",
    response_derives = "Debug, Clone",
    variables_derives = "Debug, Clone"
)]
pub struct Project;

#[derive(GraphQLQuery)]
#[graphql(
    schema_path = "graphql/railway.schema.json",
    query_path = "graphql/project_environments.graphql",
    response_derives = "Debug, Clone",
    variables_derives = "Debug, Clone"
)]
pub struct ProjectEnvironments;

#[derive(GraphQLQuery)]
#[graphql(
    schema_path = "graphql/railway.schema.json",
    query_path = "graphql/project_services.graphql",
    response_derives = "Debug, Clone",
    variables_derives = "Debug, Clone"
)]
pub struct ProjectServices;

#[derive(GraphQLQuery)]
#[graphql(
    schema_path = "graphql/railway.schema.json",
    query_path = "graphql/environment_instances.graphql",
    response_derives = "Debug, Clone",
    variables_derives = "Debug, Clone"
)]
pub struct EnvironmentInstances;

#[derive(GraphQLQuery)]
#[graphql(
    schema_path = "graphql/railway.schema.json",
    query_path = "graphql/service_instance.graphql",
    response_derives = "Debug, Clone",
    variables_derives = "Debug, Clone"
)]
pub struct ServiceInstance;

#[derive(GraphQLQuery)]
#[graphql(
    schema_path = "graphql/railway.schema.json",
    query_path = "graphql/deployments.graphql",
    response_derives = "Debug, Clone",
    variables_derives = "Debug, Clone"
)]
pub struct Deployments;

#[derive(GraphQLQuery)]
#[graphql(
    schema_path = "graphql/railway.schema.json",
    query_path = "graphql/deployment.graphql",
    response_derives = "Debug, Clone",
    variables_derives = "Debug, Clone"
)]
pub struct Deployment;

#[derive(GraphQLQuery)]
#[graphql(
    schema_path = "graphql/railway.schema.json",
    query_path = "graphql/deployment_remove.graphql",
    response_derives = "Debug, Clone",
    variables_derives = "Debug, Clone"
)]
pub struct DeploymentRemove;

#[derive(GraphQLQuery)]
#[graphql(
    schema_path = "graphql/railway.schema.json",
    query_path = "graphql/deployment_stop.graphql",
    response_derives = "Debug, Clone",
    variables_derives = "Debug, Clone"
)]
pub struct DeploymentStop;

#[derive(GraphQLQuery)]
#[graphql(
    schema_path = "graphql/railway.schema.json",
    query_path = "graphql/deployment_redeploy.graphql",
    response_derives = "Debug, Clone",
    variables_derives = "Debug, Clone"
)]
pub struct DeploymentRedeploy;

#[derive(GraphQLQuery)]
#[graphql(
    schema_path = "graphql/railway.schema.json",
    query_path = "graphql/deployment_logs.graphql",
    response_derives = "Debug, Clone",
    variables_derives = "Debug, Clone"
)]
pub struct DeploymentLogs;

#[derive(GraphQLQuery)]
#[graphql(
    schema_path = "graphql/railway.schema.json",
    query_path = "graphql/build_logs.graphql",
    response_derives = "Debug, Clone",
    variables_derives = "Debug, Clone"
)]
pub struct BuildLogs;

#[derive(GraphQLQuery)]
#[graphql(
    schema_path = "graphql/railway.schema.json",
    query_path = "graphql/project_usage.graphql",
    response_derives = "Debug, Clone",
    variables_derives = "Debug, Clone"
)]
pub struct ProjectUsage;

#[derive(GraphQLQuery)]
#[graphql(
    schema_path = "graphql/railway.schema.json",
    query_path = "graphql/estimated_usage.graphql",
    response_derives = "Debug, Clone",
    variables_derives = "Debug, Clone"
)]
pub struct EstimatedUsage;

#[derive(GraphQLQuery)]
#[graphql(
    schema_path = "graphql/railway.schema.json",
    query_path = "graphql/billing_period.graphql",
    response_derives = "Debug, Clone",
    variables_derives = "Debug, Clone"
)]
pub struct BillingPeriod;

// Operações da rotação de segredos. As que carregam segredos (respostas com senhas
// ou chaves, variáveis com valores) não derivam `Debug`.

#[derive(GraphQLQuery)]
#[graphql(
    schema_path = "graphql/railway.schema.json",
    query_path = "graphql/service_variables.graphql",
    response_derives = "Clone",
    variables_derives = "Debug, Clone"
)]
pub struct ServiceVariables;

#[derive(GraphQLQuery)]
#[graphql(
    schema_path = "graphql/railway.schema.json",
    query_path = "graphql/project_buckets.graphql",
    response_derives = "Debug, Clone",
    variables_derives = "Debug, Clone"
)]
pub struct ProjectBuckets;

#[derive(GraphQLQuery)]
#[graphql(
    schema_path = "graphql/railway.schema.json",
    query_path = "graphql/bucket_credentials.graphql",
    response_derives = "Clone",
    variables_derives = "Debug, Clone"
)]
pub struct BucketCredentials;

#[derive(GraphQLQuery)]
#[graphql(
    schema_path = "graphql/railway.schema.json",
    query_path = "graphql/database_rotation_progress.graphql",
    response_derives = "Debug, Clone",
    variables_derives = "Debug, Clone"
)]
pub struct DatabaseRotationProgress;

#[derive(GraphQLQuery)]
#[graphql(
    schema_path = "graphql/railway.schema.json",
    query_path = "graphql/environment_images.graphql",
    response_derives = "Debug, Clone",
    variables_derives = "Debug, Clone"
)]
pub struct EnvironmentImages;

#[derive(GraphQLQuery)]
#[graphql(
    schema_path = "graphql/railway.schema.json",
    query_path = "graphql/database_password_reset.graphql",
    response_derives = "Clone",
    variables_derives = "Debug, Clone"
)]
pub struct DatabasePasswordReset;

#[derive(GraphQLQuery)]
#[graphql(
    schema_path = "graphql/railway.schema.json",
    query_path = "graphql/bucket_credentials_reset.graphql",
    response_derives = "Clone",
    variables_derives = "Debug, Clone"
)]
pub struct BucketCredentialsReset;

#[derive(GraphQLQuery)]
#[graphql(
    schema_path = "graphql/railway.schema.json",
    query_path = "graphql/variable_upsert.graphql",
    response_derives = "Debug, Clone",
    variables_derives = "Clone"
)]
pub struct VariableUpsert;

#[derive(GraphQLQuery)]
#[graphql(
    schema_path = "graphql/railway.schema.json",
    query_path = "graphql/service_instance_redeploy.graphql",
    response_derives = "Debug, Clone",
    variables_derives = "Debug, Clone"
)]
pub struct ServiceInstanceRedeploy;
