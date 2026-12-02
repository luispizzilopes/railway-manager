//! Logs das operações da rotação de segredos: nenhum valor sensível. Binário próprio
//! porque o subscriber de captura precisa ser o único do processo.

use std::io::Write;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use application::railway::{RailwayGateway, RailwayToken, SecretValue};
use infrastructure::railway::{RailwayClient, Transport, TransportConfig};
use serde_json::json;
use wiremock::matchers::{body_string_contains, method};
use wiremock::{Mock, MockServer, ResponseTemplate};

fn uuid(n: u32) -> String {
    format!("00000000-0000-4000-8000-{n:012}")
}

async fn on(server: &MockServer, operation: &str, response: ResponseTemplate) {
    Mock::given(method("POST"))
        .and(body_string_contains(format!(
            "\"operationName\":\"{operation}\""
        )))
        .respond_with(response)
        .expect(1)
        .mount(server)
        .await;
}

/// Escritor de logs em memória.
#[derive(Clone, Default)]
struct Captured(Arc<Mutex<Vec<u8>>>);

impl Write for Captured {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        self.0.lock().unwrap().extend_from_slice(buf);
        Ok(buf.len())
    }

    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

#[tokio::test]
async fn logs_nao_contem_segredos() {
    let captured = Captured::default();
    let writer = captured.clone();
    let subscriber = tracing_subscriber::fmt()
        .with_max_level(tracing::Level::TRACE)
        .with_writer(move || writer.clone())
        .finish();
    tracing::subscriber::set_global_default(subscriber).unwrap();

    let server = MockServer::start().await;
    on(
        &server,
        "VariableUpsert",
        ResponseTemplate::new(200).set_body_json(json!({
            "errors": [{ "message": "invalid value valor-secreto-123" }]
        })),
    )
    .await;
    on(
        &server,
        "DatabasePasswordReset",
        ResponseTemplate::new(200).set_body_json(json!({ "data": { "databasePasswordReset": {
            "newPassword": "senha-nova-456", "rotationInProgress": false
        }}})),
    )
    .await;
    let mut config = TransportConfig::new(server.uri());
    config.retry_base = Duration::from_millis(1);
    let railway = RailwayClient::new(Transport::new(config).unwrap());
    let token = RailwayToken::new("tok-teste-0000");
    let (project, env, service) = (
        uuid(1).parse().unwrap(),
        uuid(10).parse().unwrap(),
        uuid(20).parse().unwrap(),
    );
    let _ = railway
        .upsert_variable(
            &token,
            &project,
            &env,
            &service,
            "DB",
            &SecretValue::new("valor-secreto-123"),
        )
        .await;
    railway
        .reset_database_password(&token, &env, &service, "postgres")
        .await
        .unwrap();

    let logs = String::from_utf8(captured.0.lock().unwrap().clone()).unwrap();
    assert!(logs.contains("VariableUpsert"), "{logs}");
    assert!(logs.contains("DatabasePasswordReset"), "{logs}");
    for secret in ["valor-secreto-123", "senha-nova-456", "tok-teste-0000"] {
        assert!(!logs.contains(secret), "log contém {secret}: {logs}");
    }
}
