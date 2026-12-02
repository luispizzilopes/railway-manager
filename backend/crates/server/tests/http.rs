//! API HTTP de ponta a ponta (roteador real, SQLite em memória, Railway falso).

use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use application::railway::RailwayError;
use application::testkit::{FakeRailway, rid};
use axum::Router;
use axum::body::{Body, to_bytes};
use axum::http::{Request, StatusCode, header};
use railway_manager::config::Config;
use serde_json::{Value, json};
use tower::ServiceExt;

const TOKEN: &str = "tok-http-0123456789abcdef";
const MASTER: &str = "chefe";
const PASSWORD: &str = "senha-do-admin";

struct App {
    router: Router,
    railway: Arc<FakeRailway>,
    cookie: Mutex<Option<String>>,
    /// Todos os corpos de resposta, para provar que o token nunca sai.
    bodies: Mutex<Vec<String>>,
    _frontend: tempfile::TempDir,
}

struct Reply {
    status: StatusCode,
    headers: axum::http::HeaderMap,
    json: Value,
    text: String,
}

async fn app_with(extra: &[(&str, &str)]) -> App {
    let mut vars: HashMap<String, String> = [
        ("RM_ADMIN_USERNAME", MASTER),
        ("RM_ADMIN_PASSWORD", PASSWORD),
        (
            "RM_MASTER_KEY",
            "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=",
        ),
        ("RM_LOGIN_MAX_ATTEMPTS", "3"),
        ("RM_START_TIMEOUT_SECS", "2"),
        ("RM_STOP_TIMEOUT_SECS", "2"),
        ("RM_POLL_INTERVAL_SECS", "1"),
        ("RM_POLL_MAX_INTERVAL_SECS", "1"),
    ]
    .iter()
    .map(|(k, v)| (k.to_string(), v.to_string()))
    .collect();
    for (k, v) in extra {
        vars.insert(k.to_string(), v.to_string());
    }
    let config = Config::from_lookup(|k| vars.get(k).cloned()).unwrap();
    let pool = infrastructure::sqlite::connect("sqlite::memory:")
        .await
        .unwrap();
    let railway = Arc::new(FakeRailway::new());
    railway
        .accept_token(TOKEN)
        .with_account("Ana", "ana@example.com", &[(900, "pessoal")]);
    let state = railway_manager::build_state(&config, pool, railway.clone());

    let frontend = tempfile::tempdir().unwrap();
    std::fs::write(
        frontend.path().join("index.html"),
        "<!doctype html><title>Railway Manager</title>",
    )
    .unwrap();
    std::fs::create_dir_all(frontend.path().join("assets")).unwrap();
    std::fs::write(frontend.path().join("assets/app.js"), "console.log(1)").unwrap();
    App {
        router: api::router(state, Some(frontend.path())),
        railway,
        cookie: Mutex::new(None),
        bodies: Mutex::new(vec![]),
        _frontend: frontend,
    }
}

async fn app() -> App {
    app_with(&[]).await
}

impl App {
    async fn call(&self, method: &str, path: &str, body: Option<Value>) -> Reply {
        let mut req = Request::builder().method(method).uri(path);
        if let Some(cookie) = self.cookie.lock().unwrap().clone() {
            req = req.header(header::COOKIE, cookie);
        }
        let body = match body {
            Some(json) => {
                req = req.header(header::CONTENT_TYPE, "application/json");
                Body::from(json.to_string())
            }
            None if method != "GET" => {
                req = req.header(header::CONTENT_TYPE, "application/json");
                Body::empty()
            }
            None => Body::empty(),
        };
        let response = self
            .router
            .clone()
            .oneshot(req.body(body).unwrap())
            .await
            .unwrap();
        let status = response.status();
        let headers = response.headers().clone();
        let bytes = to_bytes(response.into_body(), usize::MAX).await.unwrap();
        let text = String::from_utf8_lossy(&bytes).to_string();
        self.bodies.lock().unwrap().push(text.clone());
        Reply {
            status,
            headers,
            json: serde_json::from_str(&text).unwrap_or(Value::Null),
            text,
        }
    }

    async fn get(&self, path: &str) -> Reply {
        self.call("GET", path, None).await
    }

    async fn post(&self, path: &str, body: Value) -> Reply {
        self.call("POST", path, Some(body)).await
    }

    async fn login(&self) {
        self.login_as(MASTER, PASSWORD).await;
    }

    async fn login_as(&self, username: &str, password: &str) {
        let reply = self
            .post(
                "/api/session",
                json!({ "username": username, "password": password }),
            )
            .await;
        assert_eq!(reply.status, StatusCode::NO_CONTENT, "{}", reply.text);
        let cookie = reply.headers[header::SET_COOKIE].to_str().unwrap();
        let pair = cookie.split(';').next().unwrap().to_owned();
        *self.cookie.lock().unwrap() = Some(pair);
    }

    /// Master cria o usuário e fica logado como ele.
    async fn create_user(&self, username: &str, role: &str) -> String {
        self.login().await;
        let reply = self
            .post(
                "/api/users",
                json!({ "username": username, "password": "senha-forte-1", "role": role }),
            )
            .await;
        assert_eq!(reply.status, StatusCode::CREATED, "{}", reply.text);
        reply.json["id"].as_str().unwrap().to_owned()
    }

    async fn user_session(&self, username: &str, role: &str) {
        self.create_user(username, role).await;
        self.login_as(username, "senha-forte-1").await;
    }

    async fn with_credential(&self) {
        self.login().await;
        let reply = self
            .call(
                "PUT",
                "/api/credential",
                Some(json!({ "kind": "account", "token": TOKEN })),
            )
            .await;
        assert_eq!(reply.status, StatusCode::OK, "{}", reply.text);
    }

    fn assert_token_never_leaked(&self) {
        for body in self.bodies.lock().unwrap().iter() {
            assert!(!body.contains(TOKEN), "token vazou em: {body}");
        }
    }

    /// Projeto `loja` cadastrado com api@production (running), worker@production (stopped).
    async fn seed(&self) -> String {
        self.railway
            .add_project(1, "loja", Some(900))
            .add_environment(1, 10, "production", false)
            .add_service(1, 20, "api")
            .add_service(1, 21, "worker")
            .add_running(1, 10, 20, 100)
            .add_stopped(1, 10, 21, 101);
        let reply = self
            .post(
                "/api/projects",
                json!({ "railway_project_id": rid::<String>(1) }),
            )
            .await;
        assert_eq!(reply.status, StatusCode::CREATED, "{}", reply.text);
        let project = reply.json["project"]["id"].as_str().unwrap().to_owned();
        let reply = self
            .post(
                &format!("/api/projects/{project}/instances/import"),
                json!({ "instances": [
                    { "environment_id": rid::<String>(10), "service_id": rid::<String>(20) },
                    { "environment_id": rid::<String>(10), "service_id": rid::<String>(21) }
                ]}),
            )
            .await;
        assert_eq!(reply.status, StatusCode::OK, "{}", reply.text);
        project
    }

    async fn wait_operation(&self, id: &str) -> Value {
        for _ in 0..100 {
            let reply = self.get(&format!("/api/operations/{id}")).await;
            if reply.json["done"] == json!(true) {
                return reply.json;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        panic!("operação não terminou");
    }
}

// ---------- 5.3 acesso ----------

#[tokio::test]
async fn rotas_protegidas_exigem_sessao() {
    let app = app().await;
    for path in [
        "/api/dashboard",
        "/api/projects",
        "/api/credential",
        "/api/history",
        "/api/session",
    ] {
        let reply = app.get(path).await;
        assert_eq!(reply.status, StatusCode::UNAUTHORIZED, "{path}");
        assert_eq!(reply.json["code"], "unauthorized");
    }
    assert_eq!(app.get("/healthz").await.status, StatusCode::OK);
}

#[tokio::test]
async fn login_logout_e_cookie_seguro() {
    let app = app_with(&[("RM_COOKIE_SECURE", "true")]).await;
    let wrong = app
        .post(
            "/api/session",
            json!({ "username": MASTER, "password": "errada" }),
        )
        .await;
    assert_eq!(wrong.status, StatusCode::UNAUTHORIZED);
    assert_eq!(wrong.json["message"], "usuário ou senha incorretos");

    let ok = app
        .post(
            "/api/session",
            json!({ "username": MASTER, "password": PASSWORD }),
        )
        .await;
    let cookie = ok.headers[header::SET_COOKIE].to_str().unwrap().to_owned();
    for part in ["rm_session=", "HttpOnly", "SameSite=Strict", "Secure"] {
        assert!(cookie.contains(part), "{cookie}");
    }
    *app.cookie.lock().unwrap() = Some(cookie.split(';').next().unwrap().to_owned());
    assert_eq!(app.get("/api/session").await.status, StatusCode::OK);

    let out = app.call("DELETE", "/api/session", None).await;
    assert_eq!(out.status, StatusCode::NO_CONTENT);
    assert!(
        out.headers[header::SET_COOKIE]
            .to_str()
            .unwrap()
            .contains("Max-Age=0")
    );
    assert_eq!(
        app.get("/api/session").await.status,
        StatusCode::UNAUTHORIZED
    );
}

#[tokio::test]
async fn excesso_de_tentativas_responde_429() {
    let app = app().await;
    for _ in 0..3 {
        assert_eq!(
            app.post(
                "/api/session",
                json!({ "username": MASTER, "password": "x" })
            )
            .await
            .status,
            StatusCode::UNAUTHORIZED
        );
    }
    let blocked = app
        .post(
            "/api/session",
            json!({ "username": MASTER, "password": PASSWORD }),
        )
        .await;
    assert_eq!(blocked.status, StatusCode::TOO_MANY_REQUESTS);
    assert!(blocked.headers.contains_key(header::RETRY_AFTER));
}

#[tokio::test]
async fn mutacoes_exigem_json() {
    let app = app().await;
    app.login().await;
    let req = Request::builder()
        .method("POST")
        .uri("/api/projects")
        .header(header::COOKIE, app.cookie.lock().unwrap().clone().unwrap())
        .header(header::CONTENT_TYPE, "application/x-www-form-urlencoded")
        .body(Body::from("railway_project_id=x"))
        .unwrap();
    let response = app.router.clone().oneshot(req).await.unwrap();
    assert_eq!(response.status(), StatusCode::UNSUPPORTED_MEDIA_TYPE);
}

// ---------- 6.3 credencial, projetos e instâncias ----------

#[tokio::test]
async fn credencial_via_http_nunca_devolve_o_token() {
    let app = app().await;
    app.login().await;
    assert_eq!(
        app.get("/api/credential").await.json,
        json!({ "credential": null })
    );

    let project = app
        .call(
            "PUT",
            "/api/credential",
            Some(json!({ "kind": "project", "token": TOKEN })),
        )
        .await;
    assert_eq!(project.status, StatusCode::UNPROCESSABLE_ENTITY);
    let bad = app
        .call(
            "PUT",
            "/api/credential",
            Some(json!({ "kind": "account", "token": "tok-ruim-0000" })),
        )
        .await;
    assert_eq!(bad.status, StatusCode::UNPROCESSABLE_ENTITY);
    app.railway
        .fail_next("me", RailwayError::Unavailable("x".into()));
    let down = app
        .call(
            "PUT",
            "/api/credential",
            Some(json!({ "kind": "account", "token": TOKEN })),
        )
        .await;
    assert_eq!(down.status, StatusCode::SERVICE_UNAVAILABLE);
    let missing_ws = app
        .call(
            "PUT",
            "/api/credential",
            Some(json!({ "kind": "workspace", "token": TOKEN })),
        )
        .await;
    assert_eq!(missing_ws.status, StatusCode::BAD_REQUEST);

    let ok = app
        .call(
            "PUT",
            "/api/credential",
            Some(json!({ "kind": "account", "token": TOKEN })),
        )
        .await;
    assert_eq!(ok.status, StatusCode::OK);
    assert_eq!(ok.json["credential"]["masked_suffix"], "cdef");
    assert_eq!(ok.json["credential"]["kind"], "account");
    let get = app.get("/api/credential").await;
    assert_eq!(get.json["credential"]["label"], "Ana <ana@example.com>");

    assert_eq!(
        app.call("DELETE", "/api/credential", None).await.status,
        StatusCode::NO_CONTENT
    );
    let after = app
        .post(
            "/api/projects",
            json!({ "railway_project_id": rid::<String>(1) }),
        )
        .await;
    assert_eq!(after.status, StatusCode::CONFLICT);
    assert_eq!(after.json["code"], "integration_not_configured");
    app.assert_token_never_leaked();
}

#[tokio::test]
async fn projetos_e_instancias_via_http() {
    let app = app().await;
    app.with_credential().await;
    app.railway.add_project(2, "blog", Some(900));
    let project = app.seed().await;

    let discovered = app.get("/api/railway/projects").await;
    let names: Vec<_> = discovered.json["workspaces"][0]["projects"]
        .as_array()
        .unwrap()
        .iter()
        .map(|p| {
            (
                p["project"]["name"].as_str().unwrap().to_owned(),
                p["managed"].as_bool().unwrap(),
            )
        })
        .collect();
    assert_eq!(
        names,
        [("blog".to_string(), false), ("loja".to_string(), true)]
    );

    let dup = app
        .post(
            "/api/projects",
            json!({ "railway_project_id": rid::<String>(1) }),
        )
        .await;
    assert_eq!(dup.status, StatusCode::CONFLICT);
    let invalid = app
        .post("/api/projects", json!({ "railway_project_id": "abc" }))
        .await;
    assert_eq!(invalid.status, StatusCode::BAD_REQUEST);
    let malformed = app.post("/api/projects", json!({ "nome": 1 })).await;
    assert_eq!(malformed.status, StatusCode::BAD_REQUEST);
    let import = app
        .post(
            "/api/projects/import",
            json!({ "railway_project_ids": [rid::<String>(1), rid::<String>(2)] }),
        )
        .await;
    assert_eq!(import.json["already_managed"], json!([rid::<String>(1)]));
    assert_eq!(import.json["imported"][0]["name"], "blog");

    let edited = app
        .call(
            "PATCH",
            &format!("/api/projects/{project}"),
            Some(json!({ "display_name": "Loja", "description": "e-commerce" })),
        )
        .await;
    assert_eq!(edited.json["project"]["display_name"], "Loja");
    assert_eq!(
        app.get("/api/projects").await.json["projects"]
            .as_array()
            .unwrap()
            .len(),
        2
    );
    let synced = app
        .post(&format!("/api/projects/{project}/sync"), json!({}))
        .await;
    assert_eq!(synced.json["project"]["sync_status"], "ok");

    let envs = app
        .get(&format!("/api/projects/{project}/railway-instances"))
        .await;
    assert_eq!(
        envs.json["environments"][0]["instances"][0]["managed"],
        true
    );
    let dup = app
        .post(
            &format!("/api/projects/{project}/instances"),
            json!({ "environment_id": rid::<String>(10), "service_id": rid::<String>(20) }),
        )
        .await;
    assert_eq!(dup.status, StatusCode::CONFLICT);
    let foreign = app
        .post(
            &format!("/api/projects/{project}/instances"),
            json!({ "environment_id": rid::<String>(10), "service_id": rid::<String>(77) }),
        )
        .await;
    assert_eq!(foreign.status, StatusCode::UNPROCESSABLE_ENTITY);

    let instances = app.get(&format!("/api/projects/{project}/instances")).await;
    let list = instances.json["instances"].as_array().unwrap();
    assert_eq!(list.len(), 2);
    let worker = list
        .iter()
        .find(|i| i["service"]["name"] == "worker")
        .unwrap()["instance"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    assert_eq!(
        app.call("DELETE", &format!("/api/instances/{worker}"), None)
            .await
            .status,
        StatusCode::NO_CONTENT
    );
    assert_eq!(
        app.call("DELETE", &format!("/api/instances/{worker}"), None)
            .await
            .status,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        app.get("/api/projects/nao-existe").await.status,
        StatusCode::NOT_FOUND
    );

    assert_eq!(
        app.call("DELETE", &format!("/api/projects/{project}"), None)
            .await
            .status,
        StatusCode::NO_CONTENT
    );
    app.assert_token_never_leaked();
}

// ---------- 7.4 operações ----------

#[tokio::test]
async fn fluxo_de_plano_e_execucao() {
    let app = app().await;
    app.with_credential().await;
    let project = app.seed().await;

    let plan = app
        .post(
            "/api/operations/plan",
            json!({ "kind": "stop", "target": { "type": "project", "project_id": project } }),
        )
        .await;
    assert_eq!(plan.status, StatusCode::OK, "{}", plan.text);
    let mut actions: Vec<_> = plan.json["entries"]
        .as_array()
        .unwrap()
        .iter()
        .map(|e| {
            (
                e["service_name"].as_str().unwrap().to_owned(),
                e["action"].as_str().unwrap().to_owned(),
            )
        })
        .collect();
    actions.sort();
    assert_eq!(
        actions,
        [
            ("api".into(), "will_stop".into()),
            ("worker".into(), "will_skip".into())
        ]
    );
    let worker = plan.json["entries"]
        .as_array()
        .unwrap()
        .iter()
        .find(|e| e["service_name"] == "worker")
        .unwrap();
    assert_eq!(worker["reason"], "já está no estado desejado");
    assert_eq!(worker["reason_code"], "already_in_desired_state");

    assert_eq!(
        app.post("/api/operations", json!({})).await.status,
        StatusCode::BAD_REQUEST
    );
    assert_eq!(
        app.post("/api/operations", json!({ "plan_id": "x" }))
            .await
            .status,
        StatusCode::BAD_REQUEST
    );

    let plan_id = plan.json["plan_id"].as_str().unwrap();
    let accepted = app
        .post("/api/operations", json!({ "plan_id": plan_id }))
        .await;
    assert_eq!(accepted.status, StatusCode::ACCEPTED);
    let operation = accepted.json["operation_id"].as_str().unwrap().to_owned();

    let again = app
        .post("/api/operations", json!({ "plan_id": plan_id }))
        .await;
    assert_eq!(again.status, StatusCode::CONFLICT);
    assert_eq!(again.json["details"]["operation_id"], operation);

    let done = app.wait_operation(&operation).await;
    assert_eq!(done["operation"]["status"], "succeeded");
    let results: Vec<_> = done["items"]
        .as_array()
        .unwrap()
        .iter()
        .map(|i| i["result"].as_str().unwrap())
        .collect();
    assert_eq!(results, ["succeeded", "skipped"]);
    assert_eq!(
        app.get("/api/operations/00000000-0000-4000-8000-000000000999")
            .await
            .status,
        StatusCode::NOT_FOUND
    );
    app.assert_token_never_leaked();
}

#[tokio::test]
async fn plano_com_instancias_de_varios_projetos() {
    let app = app().await;
    app.with_credential().await;
    let loja = app.seed().await;
    app.railway
        .add_project(2, "blog", Some(900))
        .add_environment(2, 30, "production", false)
        .add_service(2, 40, "web")
        .add_running(2, 30, 40, 200);
    let blog = app
        .post(
            "/api/projects",
            json!({ "railway_project_id": rid::<String>(2) }),
        )
        .await
        .json["project"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    app.post(
        &format!("/api/projects/{blog}/instances/import"),
        json!({ "instances": [
            { "environment_id": rid::<String>(30), "service_id": rid::<String>(40) }
        ]}),
    )
    .await;
    let id_of = |list: &Value, service: &str| {
        list["instances"]
            .as_array()
            .unwrap()
            .iter()
            .find(|i| i["service"]["name"] == service)
            .unwrap()["instance"]["id"]
            .as_str()
            .unwrap()
            .to_owned()
    };
    let api = id_of(
        &app.get(&format!("/api/projects/{loja}/instances"))
            .await
            .json,
        "api",
    );
    let web = id_of(
        &app.get(&format!("/api/projects/{blog}/instances"))
            .await
            .json,
        "web",
    );

    let plan = app
        .post(
            "/api/operations/plan",
            json!({ "kind": "stop", "target": { "type": "instances", "instance_ids": [api, web] } }),
        )
        .await;
    assert_eq!(plan.status, StatusCode::OK, "{}", plan.text);
    assert_eq!(plan.json["scope"], "batch");
    let mut projects: Vec<_> = plan.json["entries"]
        .as_array()
        .unwrap()
        .iter()
        .map(|e| e["project_name"].as_str().unwrap().to_owned())
        .collect();
    projects.sort();
    assert_eq!(projects, ["blog", "loja"]);

    let ghost = "00000000-0000-4000-8000-000000000999";
    let unknown = app
        .post(
            "/api/operations/plan",
            json!({ "kind": "stop", "target": { "type": "instances", "instance_ids": [api, ghost] } }),
        )
        .await;
    assert_eq!(unknown.status, StatusCode::BAD_REQUEST);
    assert_eq!(unknown.json["code"], "unknown_instances");
    assert_eq!(unknown.json["details"]["unknown"], json!([ghost]));
}

#[tokio::test]
async fn plano_expirado_responde_410() {
    let app = app_with(&[("RM_PLAN_TTL_SECS", "1")]).await;
    app.with_credential().await;
    let project = app.seed().await;
    let plan = app
        .post(
            "/api/operations/plan",
            json!({ "kind": "start", "target": { "type": "batch", "project_ids": [project] } }),
        )
        .await;
    tokio::time::sleep(Duration::from_millis(1100)).await;
    let expired = app
        .post(
            "/api/operations",
            json!({ "plan_id": plan.json["plan_id"] }),
        )
        .await;
    assert_eq!(expired.status, StatusCode::GONE);
    assert_eq!(expired.json["code"], "plan_expired");
}

// ---------- 8.1 histórico ----------

#[tokio::test]
async fn historico_com_filtros_e_paginacao() {
    let app = app().await;
    app.with_credential().await;
    let project = app.seed().await;
    for kind in ["stop", "start"] {
        let plan = app
            .post(
                "/api/operations/plan",
                json!({ "kind": kind, "target": { "type": "project", "project_id": project } }),
            )
            .await;
        let op = app
            .post(
                "/api/operations",
                json!({ "plan_id": plan.json["plan_id"] }),
            )
            .await;
        app.wait_operation(op.json["operation_id"].as_str().unwrap())
            .await;
    }

    let all = app.get("/api/history").await;
    assert_eq!(all.json["total"], 4);
    let first = &all.json["items"][0];
    assert_eq!(first["kind"], "start", "mais recente primeiro");

    let loja = rid::<String>(1);
    let stops = app
        .get(&format!(
            "/api/history?project={loja}&kind=stop&result=succeeded&from=2000-01-01&to=2999-12-31"
        ))
        .await;
    assert_eq!(stops.json["total"], 1, "{}", stops.text);
    assert_eq!(
        stops.json["items"][0]["item"]["label"]["service_name"],
        "api"
    );

    let paged = app.get("/api/history?per_page=1&page=2").await;
    assert_eq!(
        (
            paged.json["items"].as_array().unwrap().len(),
            paged.json["page"].as_u64()
        ),
        (1, Some(2))
    );

    let inverted = app.get("/api/history?from=2026-02-01&to=2026-01-01").await;
    assert_eq!(inverted.status, StatusCode::BAD_REQUEST);
    assert_eq!(
        app.get("/api/history?kind=pause").await.status,
        StatusCode::BAD_REQUEST
    );
    assert_eq!(
        app.get("/api/history?from=ontem").await.status,
        StatusCode::BAD_REQUEST
    );
}

// ---------- 8.2 dashboard ----------

#[tokio::test]
async fn dashboard_conta_estados_do_cenario_da_spec() {
    let app = app().await;
    app.with_credential().await;
    // 2 projetos, 5 instâncias: 3 running, 1 stopped, 1 failed.
    app.railway
        .add_project(1, "loja", Some(900))
        .add_environment(1, 10, "production", false)
        .add_service(1, 20, "api")
        .add_service(1, 21, "worker")
        .add_service(1, 22, "web")
        .add_running(1, 10, 20, 100)
        .add_running(1, 10, 21, 101)
        .add_stopped(1, 10, 22, 102)
        .add_project(2, "blog", Some(900))
        .add_environment(2, 30, "production", false)
        .add_service(2, 40, "site")
        .add_service(2, 41, "cron")
        .add_running(2, 30, 40, 200);
    let crashed = domain::deployment::Deployment {
        id: rid(201),
        status: domain::deployment::DeploymentStatus::Crashed,
        can_redeploy: true,
        stopped: false,
    };
    app.railway.add_instance(
        2,
        30,
        41,
        domain::state::InstanceSnapshot {
            deleted: false,
            latest: Some(crashed),
            active: vec![],
        },
    );

    for (n, envs) in [
        (1, vec![(10, 20), (10, 21), (10, 22)]),
        (2, vec![(30, 40), (30, 41)]),
    ] {
        let created = app
            .post(
                "/api/projects",
                json!({ "railway_project_id": rid::<String>(n) }),
            )
            .await;
        let id = created.json["project"]["id"].as_str().unwrap().to_owned();
        let instances: Vec<_> = envs
            .iter()
            .map(|(e, s)| json!({ "environment_id": rid::<String>(*e), "service_id": rid::<String>(*s) }))
            .collect();
        app.post(
            &format!("/api/projects/{id}/instances/import"),
            json!({ "instances": instances }),
        )
        .await;
    }

    let dash = app.get("/api/dashboard").await;
    let i = &dash.json["indicators"];
    assert_eq!(
        (i["projects"].as_u64(), i["instances"].as_u64()),
        (Some(2), Some(5))
    );
    assert_eq!(
        (
            i["running"].as_u64(),
            i["stopped"].as_u64(),
            i["failed"].as_u64()
        ),
        (Some(3), Some(1), Some(1))
    );
    assert_eq!(dash.json["integration_ready"], true);
    assert_eq!(dash.json["alerts"], json!([]));
    let card = &dash.json["projects"][0]["environments"][0]["instances"][0];
    assert_eq!(card["freshness"], "fresh");

    // Railway indisponível: dados anteriores mantidos, frescor indisponível.
    app.railway.set_unavailable(true);
    let refresh = app.post("/api/dashboard/refresh", json!({})).await;
    assert_eq!(refresh.json["report"]["failed"], 5);
    let dash = app.get("/api/dashboard").await;
    let card = &dash.json["projects"][0]["environments"][0]["instances"][0];
    assert_eq!(card["freshness"], "unavailable");
    assert_eq!(dash.json["indicators"]["running"], 3);
}

#[tokio::test]
async fn dashboard_sem_credencial_alerta() {
    let app = app().await;
    app.login().await;
    let dash = app.get("/api/dashboard").await;
    assert_eq!(dash.json["integration_ready"], false);
    assert_eq!(dash.json["alerts"][0]["code"], "no_credential");
}

// ---------- 9.7 frontend estático ----------

#[tokio::test]
async fn frontend_com_fallback_spa_e_api_fora_dele() {
    let app = app().await;
    for path in ["/", "/projects/123", "/history"] {
        let reply = app.get(path).await;
        assert_eq!(reply.status, StatusCode::OK, "{path}");
        assert!(
            reply.text.contains("<title>Railway Manager</title>"),
            "{path}"
        );
    }
    assert_eq!(app.get("/assets/app.js").await.text, "console.log(1)");

    app.login().await;
    let api = app.get("/api/nao-existe").await;
    assert_eq!(api.status, StatusCode::NOT_FOUND);
    assert_eq!(api.json["code"], "not_found");
    assert!(!api.text.contains("<title>"));
}

// ---------- agendas (power-schedules 4.3 e 4.4) ----------

fn schedule_body(project: &str, windows: Value) -> Value {
    json!({
        "project_id": project,
        "name": "comercial",
        "timezone": "UTC",
        "days": [0, 1, 2, 3, 4, 5, 6],
        "windows": windows,
        "target": { "type": "project" }
    })
}

#[tokio::test]
async fn agendas_via_http() {
    let app = app().await;
    app.with_credential().await;
    let project = app.seed().await;

    let created = app
        .post(
            "/api/schedules",
            schedule_body(
                &project,
                json!([{ "start": "07:00", "end": "12:00" }, { "start": "13:00", "end": "18:00" }]),
            ),
        )
        .await;
    assert_eq!(created.status, StatusCode::CREATED, "{}", created.text);
    assert_eq!(created.json["next_runs"].as_array().unwrap().len(), 5);
    assert_eq!(created.json["warnings"], json!([]));
    assert_eq!(
        created.json["schedule"]["windows"][1],
        json!({ "start": "13:00", "end": "18:00" })
    );
    let id = created.json["schedule"]["id"].as_str().unwrap().to_owned();

    let list = app
        .get(&format!("/api/schedules?project_id={project}"))
        .await;
    assert_eq!(list.json["default_timezone"], "America/Sao_Paulo");
    assert_eq!(list.json["schedules"].as_array().unwrap().len(), 1);

    let mut edited = schedule_body(&project, json!([{ "start": "08:00", "end": "09:00" }]));
    edited["name"] = json!("só manhã");
    edited["days"] = json!([0, 4]);
    let updated = app
        .call("PUT", &format!("/api/schedules/{id}"), Some(edited))
        .await;
    assert_eq!(updated.status, StatusCode::OK, "{}", updated.text);
    assert_eq!(updated.json["schedule"]["name"], "só manhã");
    assert_eq!(updated.json["schedule"]["days"], json!([0, 4]));

    let paused = app
        .post(&format!("/api/schedules/{id}/pause"), json!({}))
        .await;
    assert_eq!(paused.json["schedule"]["enabled"], false);
    assert_eq!(paused.json["next_runs"], json!([]));
    let resumed = app
        .post(&format!("/api/schedules/{id}/resume"), json!({}))
        .await;
    assert_eq!(resumed.json["schedule"]["enabled"], true);

    let runs = app.get(&format!("/api/schedules/{id}/runs")).await;
    assert_eq!(runs.json["total"], 0);

    assert_eq!(
        app.call("DELETE", &format!("/api/schedules/{id}"), None)
            .await
            .status,
        StatusCode::NO_CONTENT
    );
    assert_eq!(
        app.get(&format!("/api/schedules/{id}")).await.status,
        StatusCode::NOT_FOUND
    );
    app.assert_token_never_leaked();
}

#[tokio::test]
async fn agenda_invalida_responde_400() {
    let app = app().await;
    app.with_credential().await;
    let project = app.seed().await;

    let overlap = app
        .post(
            "/api/schedules",
            schedule_body(
                &project,
                json!([{ "start": "07:00", "end": "12:00" }, { "start": "11:00", "end": "15:00" }]),
            ),
        )
        .await;
    assert_eq!(overlap.status, StatusCode::BAD_REQUEST);
    assert_eq!(overlap.json["code"], "invalid_schedule");
    assert_eq!(overlap.json["details"]["conflicts"], json!([1, 2]));

    let bad_time = app
        .post(
            "/api/schedules",
            schedule_body(&project, json!([{ "start": "7:00", "end": "12:00" }])),
        )
        .await;
    assert_eq!(
        (bad_time.status, bad_time.json["code"].clone()),
        (StatusCode::BAD_REQUEST, json!("invalid_schedule"))
    );

    let mut bad_day = schedule_body(&project, json!([{ "start": "07:00", "end": "12:00" }]));
    bad_day["days"] = json!([9]);
    assert_eq!(
        app.post("/api/schedules", bad_day).await.status,
        StatusCode::BAD_REQUEST
    );

    let mut bad_tz = schedule_body(&project, json!([{ "start": "07:00", "end": "12:00" }]));
    bad_tz["timezone"] = json!("Lua/Base");
    assert_eq!(
        app.post("/api/schedules", bad_tz).await.status,
        StatusCode::BAD_REQUEST
    );

    let mut no_project = schedule_body(&project, json!([{ "start": "07:00", "end": "12:00" }]));
    no_project.as_object_mut().unwrap().remove("project_id");
    assert_eq!(
        app.post("/api/schedules", no_project).await.status,
        StatusCode::BAD_REQUEST
    );

    assert_eq!(app.get("/api/schedules").await.json["schedules"], json!([]));
}

#[tokio::test]
async fn historico_filtra_por_origem_via_http() {
    let app = app().await;
    app.with_credential().await;
    let project = app.seed().await;
    let plan = app
        .post(
            "/api/operations/plan",
            json!({ "kind": "stop", "target": { "type": "project", "project_id": project } }),
        )
        .await;
    let op = app
        .post(
            "/api/operations",
            json!({ "plan_id": plan.json["plan_id"] }),
        )
        .await;
    app.wait_operation(op.json["operation_id"].as_str().unwrap())
        .await;

    let manual = app.get("/api/history?trigger=manual").await;
    assert_eq!(manual.json["total"], 2);
    assert_eq!(manual.json["items"][0]["trigger"], "manual");
    assert_eq!(manual.json["items"][0]["schedule_name"], Value::Null);
    assert_eq!(
        app.get("/api/history?trigger=schedule").await.json["total"],
        0
    );
    assert_eq!(
        app.get("/api/history?trigger=cron").await.status,
        StatusCode::BAD_REQUEST
    );
}

#[tokio::test]
async fn dashboard_mostra_proxima_acao_agendada() {
    use chrono::{Timelike, Utc};
    let app = app().await;
    app.with_credential().await;
    let project = app.seed().await;
    // Janela aberta agora: a próxima ação é desligar no fim dela.
    let now = Utc::now();
    let minute = |offset: i64| {
        let t = now + chrono::Duration::minutes(offset);
        format!("{:02}:{:02}", t.hour(), t.minute())
    };
    let (start, end) = (minute(-60), minute(120));
    app.post(
        "/api/schedules",
        schedule_body(&project, json!([{ "start": start, "end": end }])),
    )
    .await;

    let dash = app.get("/api/dashboard").await;
    let next = &dash.json["projects"][0]["next_action"];
    assert_eq!(next["action"], "stop", "{}", dash.text);
    assert_eq!(next["schedule_name"], "comercial");
    let at = chrono::DateTime::parse_from_rfc3339(next["at"].as_str().unwrap()).unwrap();
    assert_eq!(format!("{:02}:{:02}", at.hour(), at.minute()), end);
}

// ---------- ações agendadas (console) ----------

#[tokio::test]
async fn acoes_agendadas_criar_listar_obter_e_cancelar() {
    let app = app().await;
    app.with_credential().await;
    let project = app.seed().await;
    let soon = (chrono::Utc::now() + chrono::Duration::hours(3)).to_rfc3339();
    let later = (chrono::Utc::now() + chrono::Duration::hours(5)).to_rfc3339();

    let created = app
        .post(
            "/api/scheduled-actions",
            json!({ "kind": "stop", "run_at": later,
                    "target": { "type": "all", "environment_name": "production" },
                    "note": "fim do dia" }),
        )
        .await;
    assert_eq!(created.status, StatusCode::CREATED, "{}", created.text);
    assert_eq!(created.json["status"], "pending");
    assert_eq!(created.json["label"], "todos os projetos · production");
    assert_eq!(created.json["target"]["type"], "all");
    let id = created.json["id"].as_str().unwrap().to_owned();

    let by_project = app
        .post(
            "/api/scheduled-actions",
            json!({ "kind": "start", "run_at": soon,
                    "target": { "type": "projects", "project_ids": [project] } }),
        )
        .await;
    assert_eq!(
        by_project.status,
        StatusCode::CREATED,
        "{}",
        by_project.text
    );
    assert_eq!(by_project.json["label"], "loja");

    let list = app.get("/api/scheduled-actions?status=pending").await;
    assert_eq!(list.status, StatusCode::OK, "{}", list.text);
    assert_eq!(list.json["total"], 2);
    assert_eq!(
        list.json["items"][0]["kind"], "start",
        "pendentes da mais próxima para a mais distante"
    );
    assert!(list.json["default_timezone"].is_string());

    assert_eq!(
        app.get(&format!("/api/scheduled-actions/{id}")).await.json["note"],
        "fim do dia"
    );
    let cancelled = app
        .post(&format!("/api/scheduled-actions/{id}/cancel"), json!({}))
        .await;
    assert_eq!(cancelled.status, StatusCode::OK);
    assert_eq!(cancelled.json["status"], "cancelled");
    let again = app
        .post(&format!("/api/scheduled-actions/{id}/cancel"), json!({}))
        .await;
    assert_eq!(again.status, StatusCode::CONFLICT);
    assert!(
        again.json["message"]
            .as_str()
            .unwrap()
            .contains("cancelada")
    );
    assert_eq!(
        app.get("/api/scheduled-actions/00000000-0000-4000-8000-000000000999")
            .await
            .status,
        StatusCode::NOT_FOUND
    );
}

#[tokio::test]
async fn acoes_agendadas_validacao() {
    let app = app().await;
    app.with_credential().await;
    app.seed().await;
    let future = (chrono::Utc::now() + chrono::Duration::hours(1)).to_rfc3339();
    for body in [
        json!({ "kind": "stop", "run_at": "2000-01-01T00:00:00Z", "target": { "type": "all" } }),
        json!({ "kind": "stop", "run_at": "amanhã", "target": { "type": "all" } }),
        json!({ "kind": "restart", "run_at": future, "target": { "type": "all" } }),
        json!({ "kind": "stop", "run_at": future, "target": { "type": "projects", "project_ids": [] } }),
        json!({ "kind": "stop", "run_at": future,
                "target": { "type": "projects", "project_ids": ["00000000-0000-4000-8000-000000000999"] } }),
    ] {
        let reply = app.post("/api/scheduled-actions", body.clone()).await;
        assert_eq!(
            reply.status,
            StatusCode::BAD_REQUEST,
            "{body} → {}",
            reply.text
        );
    }
    let unknown = app
        .post(
            "/api/scheduled-actions",
            json!({ "kind": "stop", "run_at": future,
                    "target": { "type": "instances", "instance_ids": ["00000000-0000-4000-8000-000000000999"] } }),
        )
        .await;
    assert_eq!(unknown.status, StatusCode::BAD_REQUEST);
    assert_eq!(unknown.json["code"], "unknown_instances");
    assert_eq!(
        app.get("/api/scheduled-actions?status=nada").await.status,
        StatusCode::BAD_REQUEST
    );
    assert_eq!(
        app.get("/api/history?trigger=scheduled_action")
            .await
            .status,
        StatusCode::OK
    );
}

// ---------- logs ----------

fn log_line(second: u32, severity: &str, message: &str) -> domain::logs::LogLine {
    domain::logs::LogLine {
        timestamp: chrono::TimeZone::with_ymd_and_hms(&chrono::Utc, 2026, 11, 18, 10, 0, second)
            .unwrap(),
        severity: domain::logs::LogSeverity::parse(severity),
        message: message.into(),
    }
}

/// ID local da instância `api@production` do cenário `seed`.
async fn api_instance_id(app: &App, project: &str) -> String {
    let reply = app.get(&format!("/api/projects/{project}/instances")).await;
    reply.json["instances"]
        .as_array()
        .unwrap()
        .iter()
        .find(|i| i["service"]["name"] == "api")
        .unwrap()["instance"]["id"]
        .as_str()
        .unwrap()
        .to_owned()
}

#[tokio::test]
async fn logs_exigem_sessao_e_nao_chamam_o_railway() {
    let app = app().await;
    let reply = app
        .get(&format!("/api/instances/{}/logs", rid::<String>(1)))
        .await;
    assert_eq!(reply.status, StatusCode::UNAUTHORIZED);
    let reply = app
        .get(&format!("/api/instances/{}/deployments", rid::<String>(1)))
        .await;
    assert_eq!(reply.status, StatusCode::UNAUTHORIZED);
    assert!(app.railway.calls().is_empty());
}

#[tokio::test]
async fn logs_via_http_com_filtros_e_sem_efeitos_colaterais() {
    let app = app().await;
    app.with_credential().await;
    let project = app.seed().await;
    let instance = api_instance_id(&app, &project).await;
    app.railway.with_runtime_logs(
        100,
        vec![
            log_line(1, "info", "iniciando <b>servidor</b>"),
            log_line(2, "error", "falha ao conectar"),
            log_line(3, "warn", "lento"),
        ],
    );

    let reply = app.get(&format!("/api/instances/{instance}/logs")).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.text);
    assert_eq!(reply.json["deployment_id"], json!(rid::<String>(100)));
    assert_eq!(reply.json["is_current"], json!(true));
    assert_eq!(reply.json["truncated"], json!(false));
    let lines = reply.json["lines"].as_array().unwrap();
    assert_eq!(lines.len(), 3);
    assert_eq!(lines[0]["severity"], "info");
    // A mensagem é devolvida como veio; quem exibe a trata como texto.
    assert_eq!(lines[0]["message"], "iniciando <b>servidor</b>");

    let reply = app
        .get(&format!(
            "/api/instances/{instance}/logs?severity=error,warn&q=LENTO&limit=50"
        ))
        .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.text);
    assert_eq!(reply.json["lines"].as_array().unwrap().len(), 1);

    let reply = app
        .get(&format!("/api/instances/{instance}/deployments"))
        .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.text);
    assert_eq!(
        reply.json["deployments"][0]["id"],
        json!(rid::<String>(100))
    );
    assert_eq!(reply.json["deployments"][0]["is_current"], json!(true));

    // Somente leitura: nenhuma operação no histórico.
    let history = app.get("/api/history").await;
    assert_eq!(history.json["total"], json!(0), "{}", history.text);
}

#[tokio::test]
async fn logs_com_parametros_invalidos_ou_alheios() {
    let app = app().await;
    app.with_credential().await;
    let project = app.seed().await;
    let instance = api_instance_id(&app, &project).await;
    app.railway
        .with_runtime_logs(100, vec![log_line(1, "info", "ok")]);
    let before = app.railway.calls().len();

    for query in [
        "limit=5000",
        "limit=abc",
        "start=ontem",
        "start=2026-11-18T11:00:00Z&end=2026-11-18T10:00:00Z",
        "severity=barulho",
        "type=http",
        "deployment_id=nao-e-uuid",
    ] {
        let reply = app
            .get(&format!("/api/instances/{instance}/logs?{query}"))
            .await;
        assert_eq!(
            reply.status,
            StatusCode::BAD_REQUEST,
            "{query}: {}",
            reply.text
        );
    }
    assert_eq!(app.railway.calls().len(), before, "nada foi ao Railway");

    // Deploy do worker (101) não pertence à instância `api`.
    let reply = app
        .get(&format!(
            "/api/instances/{instance}/logs?deployment_id={}",
            rid::<String>(101)
        ))
        .await;
    assert_eq!(
        reply.status,
        StatusCode::UNPROCESSABLE_ENTITY,
        "{}",
        reply.text
    );

    let reply = app
        .get(&format!("/api/instances/{}/logs", rid::<String>(999)))
        .await;
    assert_eq!(reply.status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn logs_respondem_429_quando_o_railway_limita() {
    let app = app().await;
    app.with_credential().await;
    let project = app.seed().await;
    let instance = api_instance_id(&app, &project).await;
    app.railway.fail_next(
        "recent_deployments",
        RailwayError::RateLimited {
            retry_after_secs: 7,
        },
    );
    let reply = app.get(&format!("/api/instances/{instance}/logs")).await;
    assert_eq!(
        reply.status,
        StatusCode::TOO_MANY_REQUESTS,
        "{}",
        reply.text
    );
    assert_eq!(reply.json["details"]["retry_after_secs"], json!(7));
}

#[tokio::test]
async fn logs_nunca_expoem_o_token_nem_gravam_conteudo() {
    let app = app().await;
    app.with_credential().await;
    let project = app.seed().await;
    let instance = api_instance_id(&app, &project).await;
    app.railway
        .with_runtime_logs(100, vec![log_line(1, "info", "mensagem-secreta-do-log")]);
    let reply = app.get(&format!("/api/instances/{instance}/logs")).await;
    assert_eq!(reply.status, StatusCode::OK);
    app.assert_token_never_leaked();
}

// ---------- usuários e papéis ----------

const UUID: &str = "00000000-0000-4000-8000-000000000999";

#[tokio::test]
async fn login_de_usuario_comum_informa_nome_e_papel() {
    let app = app().await;
    app.user_session("Maria", "operator").await;
    let session = app.get("/api/session").await;
    assert_eq!(session.status, StatusCode::OK);
    assert_eq!(session.json["username"], "Maria");
    assert_eq!(session.json["role"], "operator");

    app.login().await;
    let session = app.get("/api/session").await;
    assert_eq!(session.json["username"], MASTER);
    assert_eq!(session.json["role"], "master");
}

#[tokio::test]
async fn usuario_nome_nao_diferencia_caixa_e_master_usa_senha_do_ambiente() {
    let app = app().await;
    app.create_user("Maria", "viewer").await;
    app.login_as("MARIA", "senha-forte-1").await;
    // A senha de um usuário não vale para o master e vice-versa.
    let reply = app
        .post(
            "/api/session",
            json!({ "username": MASTER, "password": "senha-forte-1" }),
        )
        .await;
    assert_eq!(reply.status, StatusCode::UNAUTHORIZED);
    let reply = app
        .post(
            "/api/session",
            json!({ "username": "maria", "password": PASSWORD }),
        )
        .await;
    assert_eq!(reply.status, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn falhas_de_login_sao_indistinguiveis() {
    let app = app().await;
    let id = app.create_user("maria", "viewer").await;
    app.call(
        "PATCH",
        &format!("/api/users/{id}"),
        Some(json!({ "is_active": false })),
    )
    .await;
    app.create_user("ana", "viewer").await;
    let mut replies = vec![];
    for (user, password) in [
        ("inexistente", "senha-forte-1"),
        ("maria", "senha-forte-1"),
        ("ana", "errada-errada"),
    ] {
        let reply = app
            .post(
                "/api/session",
                json!({ "username": user, "password": password }),
            )
            .await;
        assert_eq!(reply.status, StatusCode::UNAUTHORIZED, "{user}");
        replies.push(reply.json);
    }
    assert!(replies.windows(2).all(|w| w[0] == w[1]), "{replies:?}");
}

#[tokio::test]
async fn limite_de_tentativas_e_por_usuario() {
    let app = app().await;
    app.create_user("maria", "viewer").await;
    for _ in 0..3 {
        app.post(
            "/api/session",
            json!({ "username": "maria", "password": "errada-errada" }),
        )
        .await;
    }
    let blocked = app
        .post(
            "/api/session",
            json!({ "username": "maria", "password": "senha-forte-1" }),
        )
        .await;
    assert_eq!(blocked.status, StatusCode::TOO_MANY_REQUESTS);
    // Outro nome, inclusive o master, não é afetado.
    app.login().await;
}

#[tokio::test]
async fn matriz_de_permissoes_vale_para_todas_as_rotas() {
    let app = app().await;
    let roles = ["viewer", "operator", "admin"];
    for name in roles {
        app.create_user(name, name).await;
    }
    let order = |role: &str| match role {
        "viewer" => 0,
        "operator" => 1,
        "admin" => 2,
        _ => 3,
    };
    for (method, pattern, required) in api::permissions::ROUTES {
        let path = format!("/api{}", pattern.replace("{id}", UUID));
        for role in roles.iter().copied().chain(["master"]) {
            if role == "master" {
                app.login().await;
            } else {
                app.login_as(role, "senha-forte-1").await;
            }
            let reply = app.call(method, &path, Some(json!({}))).await;
            let denied = order(role) < order(required.as_str());
            assert_eq!(
                reply.status == StatusCode::FORBIDDEN,
                denied,
                "{role} {method} {path} (mínimo {required}): {}",
                reply.status
            );
            assert_ne!(reply.status, StatusCode::UNAUTHORIZED, "{method} {path}");
        }
    }
}

#[tokio::test]
async fn rota_sem_nivel_declarado_so_serve_o_master() {
    let app = app().await;
    app.user_session("ana", "admin").await;
    assert_eq!(
        app.get("/api/nao-existe").await.status,
        StatusCode::FORBIDDEN
    );
    app.login().await;
    assert_eq!(
        app.get("/api/nao-existe").await.status,
        StatusCode::NOT_FOUND
    );
}

#[tokio::test]
async fn viewer_nao_cria_operacao_e_operator_nao_mexe_no_token() {
    let app = app().await;
    app.with_credential().await;
    app.user_session("vera", "viewer").await;
    let denied = app
        .post("/api/operations", json!({ "plan_id": UUID }))
        .await;
    assert_eq!(denied.status, StatusCode::FORBIDDEN);
    assert_eq!(denied.json["code"], "forbidden");
    assert_eq!(app.get("/api/history").await.json["total"], 0);

    app.user_session("otto", "operator").await;
    let denied = app
        .call(
            "PUT",
            "/api/credential",
            Some(json!({ "kind": "account", "token": TOKEN })),
        )
        .await;
    assert_eq!(denied.status, StatusCode::FORBIDDEN);

    app.user_session("ada", "admin").await;
    let created = app
        .post(
            "/api/projects",
            json!({ "railway_project_id": rid::<String>(1) }),
        )
        .await;
    assert_ne!(created.status, StatusCode::FORBIDDEN);
}

#[tokio::test]
async fn gestao_de_usuarios_crud_validacoes_e_sem_hash() {
    let app = app().await;
    app.login().await;
    let created = app
        .post(
            "/api/users",
            json!({ "username": "Maria", "password": "senha-forte-1", "role": "operator" }),
        )
        .await;
    assert_eq!(created.status, StatusCode::CREATED);
    let id = created.json["id"].as_str().unwrap().to_owned();

    for (body, status) in [
        (
            json!({ "username": "MARIA", "password": "senha-forte-1", "role": "viewer" }),
            StatusCode::CONFLICT,
        ),
        (
            json!({ "username": MASTER, "password": "senha-forte-1", "role": "viewer" }),
            StatusCode::CONFLICT,
        ),
        (
            json!({ "username": "novo", "password": "curta", "role": "viewer" }),
            StatusCode::BAD_REQUEST,
        ),
        (
            json!({ "username": "novo", "password": "senha-forte-1", "role": "master" }),
            StatusCode::BAD_REQUEST,
        ),
        (
            json!({ "username": "novo", "password": "senha-forte-1", "role": "dono" }),
            StatusCode::BAD_REQUEST,
        ),
    ] {
        assert_eq!(
            app.post("/api/users", body.clone()).await.status,
            status,
            "{body}"
        );
    }

    let list = app.get("/api/users").await;
    assert_eq!(list.json["users"].as_array().unwrap().len(), 1);
    assert_eq!(list.json["users"][0]["role"], "operator");
    for text in [&list.text, &created.text] {
        assert!(
            !text.contains("argon2") && !text.contains("senha-forte-1"),
            "{text}"
        );
        assert!(!text.contains("password"), "{text}");
    }

    let edited = app
        .call(
            "PATCH",
            &format!("/api/users/{id}"),
            Some(json!({ "role": "admin" })),
        )
        .await;
    assert_eq!(edited.json["role"], "admin");
    let reset = app
        .post(
            &format!("/api/users/{id}/password"),
            json!({ "password": "outra-senha-9" }),
        )
        .await;
    assert_eq!(reset.status, StatusCode::NO_CONTENT);
    app.login_as("maria", "outra-senha-9").await;
    app.login().await;
    let removed = app.call("DELETE", &format!("/api/users/{id}"), None).await;
    assert_eq!(removed.status, StatusCode::NO_CONTENT);
    assert_eq!(
        app.call("DELETE", &format!("/api/users/{id}"), None)
            .await
            .status,
        StatusCode::NOT_FOUND
    );
    assert_eq!(app.get("/api/users").await.json["users"], json!([]));
}

#[tokio::test]
async fn admin_nao_gerencia_usuarios() {
    let app = app().await;
    app.user_session("ada", "admin").await;
    assert_eq!(app.get("/api/users").await.status, StatusCode::FORBIDDEN);
    let reply = app
        .post(
            "/api/users",
            json!({ "username": "x-y-z", "password": "senha-forte-1", "role": "viewer" }),
        )
        .await;
    assert_eq!(reply.status, StatusCode::FORBIDDEN);
}

#[tokio::test]
async fn mudancas_de_usuario_valem_na_proxima_requisicao() {
    let app = app().await;
    let id = app.create_user("otto", "operator").await;
    let master_cookie = app.cookie.lock().unwrap().clone();
    app.login_as("otto", "senha-forte-1").await;
    let otto_cookie = app.cookie.lock().unwrap().clone();
    let plan = json!({ "kind": "stop", "target": { "type": "project", "project_id": UUID } });
    let before = app.post("/api/operations/plan", plan.clone()).await;
    assert_ne!(before.status, StatusCode::FORBIDDEN);

    // Rebaixar vale de imediato, na mesma sessão.
    *app.cookie.lock().unwrap() = master_cookie.clone();
    app.call(
        "PATCH",
        &format!("/api/users/{id}"),
        Some(json!({ "role": "viewer" })),
    )
    .await;
    *app.cookie.lock().unwrap() = otto_cookie.clone();
    let after = app.post("/api/operations/plan", plan).await;
    assert_eq!(after.status, StatusCode::FORBIDDEN);
    assert_eq!(app.get("/api/session").await.json["role"], "viewer");

    // Desativar derruba a sessão e impede novo login.
    *app.cookie.lock().unwrap() = master_cookie;
    app.call(
        "PATCH",
        &format!("/api/users/{id}"),
        Some(json!({ "is_active": false })),
    )
    .await;
    *app.cookie.lock().unwrap() = otto_cookie;
    assert_eq!(
        app.get("/api/session").await.status,
        StatusCode::UNAUTHORIZED
    );
    let reply = app
        .post(
            "/api/session",
            json!({ "username": "otto", "password": "senha-forte-1" }),
        )
        .await;
    assert_eq!(reply.status, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn nova_senha_derruba_sessoes_do_usuario() {
    let app = app().await;
    let id = app.create_user("otto", "viewer").await;
    let master_cookie = app.cookie.lock().unwrap().clone();
    app.login_as("otto", "senha-forte-1").await;
    let otto_cookie = app.cookie.lock().unwrap().clone();
    *app.cookie.lock().unwrap() = master_cookie;
    app.post(
        &format!("/api/users/{id}/password"),
        json!({ "password": "outra-senha-9" }),
    )
    .await;
    *app.cookie.lock().unwrap() = otto_cookie;
    assert_eq!(
        app.get("/api/session").await.status,
        StatusCode::UNAUTHORIZED
    );
}

#[tokio::test]
async fn historico_registra_quem_executou_e_preserva_apos_remocao() {
    let app = app().await;
    app.with_credential().await;
    let project = app.seed().await;
    let id = app.create_user("maria", "operator").await;
    app.login_as("maria", "senha-forte-1").await;
    let plan = app
        .post(
            "/api/operations/plan",
            json!({ "kind": "stop", "target": { "type": "project", "project_id": project } }),
        )
        .await;
    let op = app
        .post(
            "/api/operations",
            json!({ "plan_id": plan.json["plan_id"] }),
        )
        .await;
    assert_eq!(op.status, StatusCode::ACCEPTED, "{}", op.text);
    app.wait_operation(op.json["operation_id"].as_str().unwrap())
        .await;

    app.login().await;
    let history = app.get("/api/history").await;
    assert_eq!(history.json["items"][0]["requested_by"], "maria");
    app.call("DELETE", &format!("/api/users/{id}"), None).await;
    let history = app.get("/api/history").await;
    assert_eq!(history.json["items"][0]["requested_by"], "maria");
}

// ---------- custos ----------

fn usage_calls(app: &App) -> usize {
    app.railway
        .calls()
        .iter()
        .filter(|c| c.starts_with("project_usage"))
        .count()
}

#[tokio::test]
async fn custos_via_http_para_viewer_com_cache() {
    use domain::costs::UsageMeasure;
    let app = app().await;
    app.with_credential().await;
    app.seed().await;
    // 43.200 vCPU-minutos = US$ 20 no preço padrão.
    app.railway
        .with_usage(1, Some(20), UsageMeasure::Cpu, 43_200.0)
        .with_estimate(1, UsageMeasure::Cpu, 86_400.0);

    app.user_session("vera", "viewer").await;
    let reply = app.get("/api/costs").await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.text);
    let body = &reply.json;
    assert_eq!(body["currency"], "USD");
    assert_eq!(body["stale"], false);
    let current = body["totals"]["current"].as_f64().unwrap();
    assert!((current - 20.0).abs() < 1e-6, "{current}");
    let estimated = body["totals"]["estimated"].as_f64().unwrap();
    assert!((estimated - 40.0).abs() < 1e-6, "{estimated}");
    let project = &body["projects"][0];
    assert_eq!(project["name"], "loja");
    assert_eq!(project["status"], "ok");
    assert_eq!(project["services"][0]["name"], "api");
    assert_eq!(project["services"][0]["managed"], true);

    // Segunda leitura vem do cache.
    assert_eq!(usage_calls(&app), 1);
    assert_eq!(app.get("/api/costs").await.status, StatusCode::OK);
    assert_eq!(usage_calls(&app), 1);

    // Viewer não força a releitura e nada é consultado.
    let denied = app.post("/api/costs/refresh", json!({})).await;
    assert_eq!(denied.status, StatusCode::FORBIDDEN);
    assert_eq!(usage_calls(&app), 1);

    app.user_session("otto", "operator").await;
    let refreshed = app.post("/api/costs/refresh", json!({})).await;
    assert_eq!(refreshed.status, StatusCode::OK, "{}", refreshed.text);
    assert_eq!(usage_calls(&app), 2);
    app.assert_token_never_leaked();
}

#[tokio::test]
async fn custos_sem_credencial_respondem_409() {
    let app = app().await;
    app.login().await;
    let reply = app.get("/api/costs").await;
    assert_eq!(reply.status, StatusCode::CONFLICT);
    assert_eq!(reply.json["code"], "integration_not_configured");
}

#[tokio::test]
async fn custos_com_railway_indisponivel() {
    let app = app().await;
    app.with_credential().await;
    app.seed().await;
    app.railway.set_unavailable(true);
    let reply = app.get("/api/costs").await;
    assert_eq!(
        reply.status,
        StatusCode::SERVICE_UNAVAILABLE,
        "{}",
        reply.text
    );
    assert_eq!(reply.json["code"], "railway_unavailable");

    // Com leitura anterior, a atualização que falha devolve os dados antigos marcados.
    app.railway.set_unavailable(false);
    assert_eq!(app.get("/api/costs").await.status, StatusCode::OK);
    app.railway.set_unavailable(true);
    let reply = app.post("/api/costs/refresh", json!({})).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.text);
    assert_eq!(reply.json["stale"], true);
    assert_eq!(reply.json["error"]["code"], "railway_unavailable");
}

#[tokio::test]
async fn custos_com_rate_limit_respondem_429() {
    let app = app().await;
    app.with_credential().await;
    app.seed().await;
    app.railway.fail_usage(
        1,
        RailwayError::RateLimited {
            retry_after_secs: 12,
        },
    );
    let reply = app.get("/api/costs").await;
    assert_eq!(
        reply.status,
        StatusCode::TOO_MANY_REQUESTS,
        "{}",
        reply.text
    );
    assert_eq!(reply.json["details"]["retry_after_secs"], json!(12));
}

// ---------- rotação de segredos (change add-secret-rotation) ----------

#[tokio::test]
async fn rotacao_de_segredo_pela_api_sem_expor_valores() {
    let app = app().await;
    app.with_credential().await;
    let project = app.seed().await;
    app.railway
        .add_service(1, 22, "Postgres")
        .add_running(1, 10, 22, 102)
        .with_image(10, 22, "ghcr.io/railwayapp-templates/postgres-ssl:16")
        .with_variable(10, 22, "PGPASSWORD", "senha-velha-http");

    let candidates = app
        .get(&format!("/api/projects/{project}/secret-candidates"))
        .await;
    assert_eq!(candidates.status, StatusCode::OK, "{}", candidates.text);
    let db = candidates.json[0]["databases"]
        .as_array()
        .unwrap()
        .iter()
        .find(|d| d["name"] == "Postgres")
        .unwrap()
        .clone();
    assert_eq!(db["suggested_engine"], "postgres");

    let body = json!({
        "project_id": project,
        "railway_environment_id": rid::<String>(10),
        "kind": "database",
        "railway_service_id": rid::<String>(22),
        "engine": "postgres",
    });
    let created = app.post("/api/secret-sources", body.clone()).await;
    assert_eq!(created.status, StatusCode::CREATED, "{}", created.text);
    let source = created.json["id"].as_str().unwrap().to_owned();
    assert_eq!(
        app.post("/api/secret-sources", body).await.status,
        StatusCode::CONFLICT
    );

    let instances = app.get(&format!("/api/projects/{project}/instances")).await;
    let api = instances.json["instances"]
        .as_array()
        .unwrap()
        .iter()
        .find(|v| v["service"]["name"] == "api")
        .unwrap()["instance"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let bindings = format!("/api/secret-sources/{source}/bindings");
    let bad = app
        .post(
            &bindings,
            json!({ "service_instance_id": api, "variable_name": "X", "mode": "template",
                    "template": "Password=fixa" }),
        )
        .await;
    assert_eq!(bad.status, StatusCode::BAD_REQUEST, "{}", bad.text);
    let binding = json!({
        "service_instance_id": api,
        "variable_name": "ConnectionStrings__DefaultConnection",
        "mode": "template",
        "template": "Host=db;Password={{password}}",
    });
    let created = app.post(&bindings, binding.clone()).await;
    assert_eq!(created.status, StatusCode::CREATED, "{}", created.text);
    assert_eq!(
        app.post(&bindings, binding).await.status,
        StatusCode::CONFLICT
    );

    let schedule = app
        .call(
            "PATCH",
            &format!("/api/secret-sources/{source}"),
            Some(json!({ "schedule": { "interval_days": 30, "enabled": true } })),
        )
        .await;
    assert_eq!(schedule.status, StatusCode::OK, "{}", schedule.text);
    assert_eq!(schedule.json["schedule"]["interval_days"], 30);

    let plan = app
        .post(
            &format!("/api/secret-sources/{source}/plan"),
            json!({ "kind": "rotate" }),
        )
        .await;
    assert_eq!(plan.status, StatusCode::OK, "{}", plan.text);
    assert_eq!(plan.json["bindings"][0]["redeploy"], "redeploy");
    let started = app
        .post(
            "/api/secret-rotations",
            json!({ "plan_id": plan.json["id"] }),
        )
        .await;
    assert_eq!(started.status, StatusCode::ACCEPTED, "{}", started.text);
    let rotation = started.json["rotation_id"].as_str().unwrap().to_owned();
    let mut done = Value::Null;
    for _ in 0..100 {
        let reply = app.get(&format!("/api/secret-rotations/{rotation}")).await;
        if reply.json["done"] == json!(true) {
            done = reply.json;
            break;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    assert_eq!(done["rotation"]["status"], "succeeded", "{done}");
    assert_eq!(done["items"][0]["redeploy_result"], "succeeded");
    let reused = app
        .post(
            "/api/secret-rotations",
            json!({ "plan_id": plan.json["id"] }),
        )
        .await;
    assert_eq!(reused.status, StatusCode::CONFLICT);

    let list = app.get("/api/secret-sources").await;
    assert_eq!(list.json[0]["binding_count"], 1);
    assert_eq!(list.json[0]["last_rotation"]["status"], "succeeded");
    let history = app
        .get(&format!("/api/secret-sources/{source}/rotations"))
        .await;
    assert_eq!(history.json["total"], 1);
    app.get(&format!("/api/secret-sources/{source}")).await;

    let new = app.railway.variable(10, 22, "PGPASSWORD").unwrap();
    assert_eq!(
        app.railway
            .variable(10, 20, "ConnectionStrings__DefaultConnection")
            .unwrap(),
        format!("Host=db;Password={new}")
    );
    for body in app.bodies.lock().unwrap().iter() {
        assert!(!body.contains(&new), "senha nova vazou em: {body}");
        assert!(
            !body.contains("senha-velha-http"),
            "senha antiga vazou em: {body}"
        );
    }
    app.assert_token_never_leaked();

    // Operator não vê nem rotaciona segredos.
    app.user_session("otto", "operator").await;
    assert_eq!(
        app.get("/api/secret-sources").await.status,
        StatusCode::FORBIDDEN
    );
    let denied = app
        .post(
            &format!("/api/secret-sources/{source}/plan"),
            json!({ "kind": "rotate" }),
        )
        .await;
    assert_eq!(denied.status, StatusCode::FORBIDDEN);
}

#[tokio::test]
async fn fonte_personalizada_pela_api() {
    let app = app().await;
    app.with_credential().await;
    let project = app.seed().await;
    let body = json!({
        "project_id": project,
        "railway_environment_id": rid::<String>(10),
        "kind": "custom",
        "railway_service_id": rid::<String>(20),
        "variable_name": "JWT_SECRET",
        "secret_length": 64,
        "secret_charset": "hex",
    });
    let created = app.post("/api/secret-sources", body).await;
    assert_eq!(created.status, StatusCode::CREATED, "{}", created.text);
    assert_eq!(created.json["target"]["kind"], "custom");
    assert_eq!(created.json["target"]["service_name"], "api");
    assert_eq!(created.json["target"]["generator"]["length"], 64);
    let id = created.json["id"].as_str().unwrap();
    let patched = app
        .call(
            "PATCH",
            &format!("/api/secret-sources/{id}"),
            Some(json!({ "secret_length": 24 })),
        )
        .await;
    assert_eq!(patched.status, StatusCode::OK, "{}", patched.text);
    assert_eq!(patched.json["target"]["generator"]["length"], 24);
    assert_eq!(patched.json["target"]["generator"]["charset"], "hex");
    let too_short = app
        .post(
            "/api/secret-sources",
            json!({ "project_id": project, "railway_environment_id": rid::<String>(10),
                    "kind": "custom", "railway_service_id": rid::<String>(21),
                    "variable_name": "X", "secret_length": 4 }),
        )
        .await;
    assert_eq!(
        too_short.status,
        StatusCode::BAD_REQUEST,
        "{}",
        too_short.text
    );
}
