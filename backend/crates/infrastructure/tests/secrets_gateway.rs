//! `RailwayClient` nas operações da rotação de segredos: mapeamento, salvaguardas
//! enviadas ao Railway, resultado incerto e ausência de valores nos logs.

use std::time::Duration;

use application::railway::{RailwayError, RailwayGateway, RailwayToken, SecretValue};
use domain::ids::{RailwayBucketId, RailwayEnvironmentId, RailwayProjectId, RailwayServiceId};
use infrastructure::railway::{RailwayClient, Transport, TransportConfig};
use serde_json::{Value, json};
use wiremock::matchers::{body_partial_json, body_string_contains, method};
use wiremock::{Mock, MockServer, ResponseTemplate};

fn uuid(n: u32) -> String {
    format!("00000000-0000-4000-8000-{n:012}")
}

fn token() -> RailwayToken {
    RailwayToken::new("tok-teste-0000")
}

fn project() -> RailwayProjectId {
    uuid(1).parse().unwrap()
}

fn env() -> RailwayEnvironmentId {
    uuid(10).parse().unwrap()
}

fn service() -> RailwayServiceId {
    uuid(20).parse().unwrap()
}

fn bucket() -> RailwayBucketId {
    uuid(30).parse().unwrap()
}

fn client_with(server: &MockServer, timeout: Duration) -> RailwayClient {
    let mut config = TransportConfig::new(server.uri());
    config.retry_base = Duration::from_millis(1);
    config.rps = 100;
    config.request_timeout = timeout;
    RailwayClient::new(Transport::new(config).unwrap())
}

fn client(server: &MockServer) -> RailwayClient {
    client_with(server, Duration::from_secs(5))
}

async fn on(
    server: &MockServer,
    operation: &str,
    extra: Option<Value>,
    response: ResponseTemplate,
) {
    let mut mock = Mock::given(method("POST")).and(body_string_contains(format!(
        "\"operationName\":\"{operation}\""
    )));
    if let Some(extra) = extra {
        mock = mock.and(body_partial_json(extra));
    }
    mock.respond_with(response).expect(1).mount(server).await;
}

fn ok(body: Value) -> ResponseTemplate {
    ResponseTemplate::new(200).set_body_json(body)
}

#[tokio::test]
async fn le_variaveis_sem_renderizar() {
    let server = MockServer::start().await;
    on(
        &server,
        "ServiceVariables",
        Some(json!({ "variables": { "unrendered": true, "serviceId": uuid(20) } })),
        ok(json!({ "data": { "variables": { "PGPASSWORD": "abc", "DATABASE_URL": "${{X.Y}}" } } })),
    )
    .await;
    let vars = client(&server)
        .service_variables(&token(), &project(), &env(), &service(), true)
        .await
        .unwrap();
    assert_eq!(vars["PGPASSWORD"].expose(), "abc");
    assert_eq!(vars["DATABASE_URL"].expose(), "${{X.Y}}");
    assert!(
        !format!("{vars:?}").contains("abc"),
        "Debug não revela valores"
    );
}

#[tokio::test]
async fn reset_de_senha_envia_tipo_e_le_progresso() {
    let server = MockServer::start().await;
    on(
        &server,
        "DatabasePasswordReset",
        Some(json!({ "variables": { "databaseType": "postgres", "serviceId": uuid(20) } })),
        ok(json!({ "data": { "databasePasswordReset": {
            "newPassword": "nova", "rotationInProgress": true
        }}})),
    )
    .await;
    on(
        &server,
        "DatabaseRotationProgress",
        None,
        ok(json!({ "data": { "databasePasswordRotationProgress": { "phase": "DONE", "error": null } } })),
    )
    .await;
    let railway = client(&server);
    let reset = railway
        .reset_database_password(&token(), &env(), &service(), "postgres")
        .await
        .unwrap();
    assert_eq!(reset.new_password.expose(), "nova");
    assert!(reset.in_progress);
    let progress = railway
        .database_rotation_progress(&token(), &env(), &service())
        .await
        .unwrap()
        .unwrap();
    assert_eq!(progress.phase, "DONE");
}

#[tokio::test]
async fn progresso_nulo_quando_nao_ha_rotacao() {
    let server = MockServer::start().await;
    on(
        &server,
        "DatabaseRotationProgress",
        None,
        ok(json!({ "data": { "databasePasswordRotationProgress": null } })),
    )
    .await;
    let progress = client(&server)
        .database_rotation_progress(&token(), &env(), &service())
        .await
        .unwrap();
    assert_eq!(progress, None);
}

#[tokio::test]
async fn buckets_e_chaves_mais_recentes() {
    let server = MockServer::start().await;
    on(
        &server,
        "ProjectBuckets",
        None,
        ok(json!({ "data": { "project": { "buckets": {
            "edges": [
                { "node": { "id": uuid(30), "name": "arquivos", "deletedAt": null } },
                { "node": { "id": uuid(31), "name": "velho", "deletedAt": "2026-01-01T00:00:00Z" } }
            ],
            "pageInfo": { "hasNextPage": false, "endCursor": null }
        }}}})),
    )
    .await;
    on(
        &server,
        "BucketCredentials",
        None,
        ok(json!({ "data": { "bucketS3Credentials": [
            { "accessKeyId": "AK1", "secretAccessKey": "SK1", "createdAt": "2026-01-01T00:00:00Z" },
            { "accessKeyId": "AK2", "secretAccessKey": "SK2", "createdAt": "2026-06-01T00:00:00Z" }
        ]}})),
    )
    .await;
    let railway = client(&server);
    let buckets = railway.list_buckets(&token(), &project()).await.unwrap();
    assert_eq!(buckets.len(), 1);
    assert_eq!(buckets[0].name, "arquivos");
    let keys = railway
        .bucket_keys(&token(), &project(), &env(), &bucket())
        .await
        .unwrap()
        .unwrap();
    assert_eq!(keys.access_key_id.expose(), "AK2");
    assert_eq!(keys.secret_access_key.expose(), "SK2");
}

#[tokio::test]
async fn reset_do_bucket_devolve_chaves_novas() {
    let server = MockServer::start().await;
    on(
        &server,
        "BucketCredentialsReset",
        Some(json!({ "variables": { "bucketId": uuid(30) } })),
        ok(json!({ "data": { "bucketCredentialsReset": {
            "accessKeyId": "AKN", "secretAccessKey": "SKN", "createdAt": "2026-06-01T00:00:00Z"
        }}})),
    )
    .await;
    let keys = client(&server)
        .reset_bucket_keys(&token(), &project(), &env(), &bucket())
        .await
        .unwrap();
    assert_eq!(keys.access_key_id.expose(), "AKN");
}

#[tokio::test]
async fn imagens_do_ambiente() {
    let server = MockServer::start().await;
    on(
        &server,
        "EnvironmentImages",
        None,
        ok(json!({ "data": { "environment": {
            "id": uuid(10), "deletedAt": null,
            "serviceInstances": {
                "edges": [
                    { "node": { "serviceId": uuid(20), "serviceName": "Postgres", "deletedAt": null,
                                "source": { "image": "ghcr.io/railwayapp-templates/postgres-ssl:16" } } },
                    { "node": { "serviceId": uuid(21), "serviceName": "API", "deletedAt": null,
                                "source": { "image": null } } }
                ],
                "pageInfo": { "hasNextPage": false, "endCursor": null }
            }
        }}})),
    )
    .await;
    let images = client(&server)
        .service_images(&token(), &env())
        .await
        .unwrap();
    assert_eq!(images.len(), 2);
    assert_eq!(
        images[0].image.as_deref(),
        Some("ghcr.io/railwayapp-templates/postgres-ssl:16")
    );
    assert_eq!(images[1].image, None);
}

#[tokio::test]
async fn grava_variavel_e_redeploya() {
    let server = MockServer::start().await;
    on(
        &server,
        "VariableUpsert",
        Some(json!({ "variables": { "name": "DB", "value": "v" } })),
        ok(json!({ "data": { "variableUpsert": true } })),
    )
    .await;
    on(
        &server,
        "ServiceInstanceRedeploy",
        None,
        ok(json!({ "data": { "serviceInstanceRedeploy": true } })),
    )
    .await;
    let railway = client(&server);
    railway
        .upsert_variable(
            &token(),
            &project(),
            &env(),
            &service(),
            "DB",
            &SecretValue::new("v"),
        )
        .await
        .unwrap();
    railway
        .redeploy_service_instance(&token(), &env(), &service())
        .await
        .unwrap();
    let body =
        String::from_utf8(server.received_requests().await.unwrap()[0].body.clone()).unwrap();
    assert!(body.contains("skipDeploys: true"), "{body}");
}

#[tokio::test]
async fn gravacao_recusada_e_erro() {
    let server = MockServer::start().await;
    on(
        &server,
        "VariableUpsert",
        None,
        ok(json!({ "data": { "variableUpsert": false } })),
    )
    .await;
    let err = client(&server)
        .upsert_variable(
            &token(),
            &project(),
            &env(),
            &service(),
            "DB",
            &SecretValue::new("v"),
        )
        .await
        .unwrap_err();
    assert!(matches!(err, RailwayError::Unknown(_)), "{err:?}");
}

#[tokio::test]
async fn reset_sem_resposta_e_incerto_e_nao_repete() {
    let server = MockServer::start().await;
    on(
        &server,
        "DatabasePasswordReset",
        None,
        ok(json!({ "data": { "databasePasswordReset": { "newPassword": "x", "rotationInProgress": false } } }))
            .set_delay(Duration::from_millis(500)),
    )
    .await;
    let err = client_with(&server, Duration::from_millis(100))
        .reset_database_password(&token(), &env(), &service(), "postgres")
        .await
        .unwrap_err();
    assert!(matches!(err, RailwayError::Uncertain(_)), "{err:?}");
}
