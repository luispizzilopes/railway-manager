//! Repositórios da rotação de segredos: unicidade, cascatas, histórico preservado,
//! consumo de plano, bloqueio por fonte e recuperação após reinício.

use application::ports::*;
use chrono::{DateTime, Duration, Utc};
use domain::catalog::{Environment, Project, Service, ServiceInstance};
use domain::credential::{CredentialKind, CredentialMetadata};
use domain::ids::*;
use domain::secrets::*;
use infrastructure::sqlite::*;
use sqlx::SqlitePool;

fn rid<T: std::str::FromStr>(n: u32) -> T
where
    T::Err: std::fmt::Debug,
{
    format!("00000000-0000-4000-8000-{n:012}").parse().unwrap()
}

struct Fixture {
    pool: SqlitePool,
    sources: SqliteSecretSources,
    rotations: SqliteSecretRotations,
    project: Project,
    env: Environment,
    api: ServiceInstance,
}

async fn fixture() -> Fixture {
    let pool = connect("sqlite::memory:").await.unwrap();
    let meta =
        CredentialMetadata::validated(CredentialKind::Account, None, "ana", "tok-0123", Utc::now())
            .unwrap();
    let credential = meta.id;
    SqliteCredentials::new(pool.clone())
        .replace(&StoredCredential {
            metadata: meta,
            sealed: SealedSecret {
                ciphertext: vec![1],
                nonce: vec![4; 24],
                key_version: 1,
            },
        })
        .await
        .unwrap();
    let project = Project::new(credential, rid(1), "Kerdos", None, Utc::now()).unwrap();
    SqliteProjects::new(pool.clone())
        .insert(&project)
        .await
        .unwrap();
    let inv = SqliteInventory::new(pool.clone());
    let env = inv
        .upsert_environment(&Environment::new(project.id, rid(10), "production", false).unwrap())
        .await
        .unwrap();
    let service = inv
        .upsert_service(&Service::new(project.id, rid(21), "Kerdos API").unwrap())
        .await
        .unwrap();
    let api = ServiceInstance::new(&service, &env).unwrap();
    inv.insert_instance(&api).await.unwrap();
    Fixture {
        sources: SqliteSecretSources::new(pool.clone()),
        rotations: SqliteSecretRotations::new(pool.clone()),
        pool,
        project,
        env,
        api,
    }
}

fn database(f: &Fixture, service: u32) -> SecretSource {
    SecretSource::new(
        f.project.id,
        f.env.id,
        "Kerdos DB",
        SourceTarget::Database {
            railway_service_id: rid(service),
            engine: DatabaseEngine::Postgres,
        },
        Utc::now(),
    )
    .unwrap()
}

fn binding(source: &SecretSource, instance: ServiceInstanceId, var: &str) -> SecretBinding {
    SecretBinding {
        id: SecretBindingId::new(),
        source_id: source.id,
        spec: BindingSpec {
            service_instance_id: instance,
            variable_name: var.into(),
            mode: BindingMode::Template,
            field: None,
            template: Some("Password={{password}}".into()),
        },
    }
}

fn rotation(
    source: &SecretSource,
    status: RotationStatus,
    plan: Option<SecretPlanId>,
    at: DateTime<Utc>,
) -> SecretRotation {
    SecretRotation {
        id: SecretRotationId::new(),
        source_id: Some(source.id),
        source_name: source.display_name.clone(),
        project_name: "Kerdos".into(),
        environment_name: "production".into(),
        railway_project_id: rid(1),
        railway_environment_id: rid(10),
        target: source.target.clone(),
        kind: RotationKind::Rotate,
        trigger: RotationTrigger::Manual,
        requested_by: "ana".into(),
        plan_id: plan,
        status,
        error_message: None,
        created_at: at,
        started_at: None,
        finished_at: None,
    }
}

fn item(rotation: &SecretRotation, b: &SecretBinding) -> SecretRotationItem {
    SecretRotationItem {
        id: SecretRotationItemId::new(),
        rotation_id: rotation.id,
        binding_id: Some(b.id),
        service_instance_id: Some(b.spec.service_instance_id),
        project_name: "Kerdos".into(),
        service_name: "Kerdos API".into(),
        environment_name: "production".into(),
        railway_project_id: rid(1),
        railway_service_id: rid(21),
        railway_environment_id: rid(10),
        variable_name: b.spec.variable_name.clone(),
        mode: b.spec.mode,
        field: b.spec.field,
        template: b.spec.template.clone(),
        write_result: StepResult::Pending,
        redeploy_result: StepResult::Pending,
        error_message: None,
    }
}

fn plan(source: &SecretSource, expires_at: DateTime<Utc>) -> SecretPlan {
    SecretPlan {
        id: SecretPlanId::new(),
        source_id: source.id,
        kind: RotationKind::Rotate,
        source: None,
        bindings: vec![],
        warnings: vec!["aviso".into()],
        created_at: Utc::now(),
        expires_at,
    }
}

#[tokio::test]
async fn crud_de_fonte_e_unicidade() {
    let f = fixture().await;
    let mut source = database(&f, 20);
    f.sources.insert(&source).await.unwrap();
    let stored = f.sources.get(source.id).await.unwrap().unwrap();
    assert_eq!(
        (&stored.display_name, &stored.target, stored.schedule),
        (&source.display_name, &source.target, None)
    );

    let duplicate = database(&f, 20);
    assert!(matches!(
        f.sources.insert(&duplicate).await,
        Err(RepoError::Conflict(_))
    ));

    let bucket = SecretSource::new(
        f.project.id,
        f.env.id,
        "Arquivos",
        SourceTarget::Bucket {
            railway_bucket_id: rid(30),
        },
        Utc::now(),
    )
    .unwrap();
    f.sources.insert(&bucket).await.unwrap();

    source.rename("Banco principal").unwrap();
    source.set_engine(DatabaseEngine::Mysql).unwrap();
    source.schedule = Some(RotationSchedule::configure(None, 30, true, Utc::now()).unwrap());
    f.sources.update(&source).await.unwrap();
    let stored = f.sources.get(source.id).await.unwrap().unwrap();
    assert_eq!(stored.display_name, "Banco principal");
    assert_eq!(stored.schedule.map(|s| s.interval_days), Some(30));
    assert!(matches!(
        stored.target,
        SourceTarget::Database {
            engine: DatabaseEngine::Mysql,
            ..
        }
    ));
    let names: Vec<_> = f
        .sources
        .list()
        .await
        .unwrap()
        .into_iter()
        .map(|s| s.display_name)
        .collect();
    assert_eq!(names, ["Arquivos", "Banco principal"]);
}

#[tokio::test]
async fn vinculos_unicos_e_cascata_preserva_historico() {
    let f = fixture().await;
    let source = database(&f, 20);
    f.sources.insert(&source).await.unwrap();
    let b = binding(&source, f.api.id, "ConnectionStrings__DefaultConnection");
    f.sources.insert_binding(&b).await.unwrap();
    assert!(matches!(
        f.sources
            .insert_binding(&binding(
                &source,
                f.api.id,
                "ConnectionStrings__DefaultConnection"
            ))
            .await,
        Err(RepoError::Conflict(_))
    ));
    let mut edited = b.clone();
    edited.spec.template = Some("Pwd={{password}}".into());
    f.sources.update_binding(&edited).await.unwrap();
    assert_eq!(
        f.sources.list_bindings(source.id).await.unwrap(),
        [edited.clone()]
    );

    let mut done = rotation(&source, RotationStatus::Succeeded, None, Utc::now());
    done.finished_at = Some(Utc::now());
    f.rotations
        .insert(&done, &[item(&done, &edited)])
        .await
        .unwrap();

    f.sources.delete(source.id).await.unwrap();
    assert!(f.sources.get_binding(b.id).await.unwrap().is_none());
    let (kept, items) = f.rotations.get(done.id).await.unwrap().unwrap();
    assert_eq!(kept.source_id, None);
    assert_eq!(kept.source_name, "Kerdos DB");
    assert_eq!(items[0].binding_id, None);
    assert_eq!(
        items[0].variable_name,
        "ConnectionStrings__DefaultConnection"
    );
}

#[tokio::test]
async fn plano_expirado_reusado_e_consumido() {
    let f = fixture().await;
    let source = database(&f, 20);
    f.sources.insert(&source).await.unwrap();
    let now = Utc::now();

    let expired = plan(&source, now - Duration::seconds(1));
    f.rotations.save_plan(&expired).await.unwrap();
    let r = rotation(&source, RotationStatus::Pending, Some(expired.id), now);
    assert_eq!(
        f.rotations
            .consume_plan(expired.id, now, &r, &[])
            .await
            .unwrap(),
        SecretPlanOutcome::Expired
    );

    let valid = plan(&source, now + Duration::minutes(5));
    f.rotations.save_plan(&valid).await.unwrap();
    assert_eq!(
        f.rotations.get_plan(valid.id).await.unwrap(),
        Some(valid.clone())
    );
    let r = rotation(&source, RotationStatus::Pending, Some(valid.id), now);
    assert_eq!(
        f.rotations
            .consume_plan(valid.id, now, &r, &[])
            .await
            .unwrap(),
        SecretPlanOutcome::Created
    );
    let again = rotation(&source, RotationStatus::Pending, Some(valid.id), now);
    assert_eq!(
        f.rotations
            .consume_plan(valid.id, now, &again, &[])
            .await
            .unwrap(),
        SecretPlanOutcome::AlreadyConsumed(Some(r.id))
    );
    assert_eq!(
        f.rotations
            .consume_plan(SecretPlanId::new(), now, &again, &[])
            .await
            .unwrap(),
        SecretPlanOutcome::NotFound
    );
}

#[tokio::test]
async fn uma_rotacao_ativa_por_fonte() {
    let f = fixture().await;
    let source = database(&f, 20);
    f.sources.insert(&source).await.unwrap();
    let now = Utc::now();

    let first = plan(&source, now + Duration::minutes(5));
    let second = plan(&source, now + Duration::minutes(5));
    f.rotations.save_plan(&first).await.unwrap();
    f.rotations.save_plan(&second).await.unwrap();
    let a = rotation(&source, RotationStatus::Pending, Some(first.id), now);
    let b = rotation(&source, RotationStatus::Pending, Some(second.id), now);
    assert_eq!(
        f.rotations
            .consume_plan(first.id, now, &a, &[])
            .await
            .unwrap(),
        SecretPlanOutcome::Created
    );
    assert_eq!(
        f.rotations
            .consume_plan(second.id, now, &b, &[])
            .await
            .unwrap(),
        SecretPlanOutcome::Conflict
    );
    assert!(f.rotations.has_active(source.id).await.unwrap());
    // O plano recusado continua utilizável.
    let consumed: Option<String> =
        sqlx::query_scalar("SELECT consumed_at FROM secret_rotation_plans WHERE id = ?")
            .bind(second.id.to_string())
            .fetch_one(&f.pool)
            .await
            .unwrap();
    assert_eq!(consumed, None);

    // Sem plano (agenda): ativa em conflito; registro `skipped` é aceito.
    let scheduled = rotation(&source, RotationStatus::Pending, None, now);
    assert!(matches!(
        f.rotations.insert(&scheduled, &[]).await,
        Err(RepoError::Conflict(_))
    ));
    let skipped = rotation(&source, RotationStatus::Skipped, None, now);
    f.rotations.insert(&skipped, &[]).await.unwrap();

    let mut finished = a.clone();
    finished.status = RotationStatus::Succeeded;
    f.rotations.update(&finished).await.unwrap();
    assert!(!f.rotations.has_active(source.id).await.unwrap());
}

#[tokio::test]
async fn historico_paginado_e_ultima_por_fonte() {
    let f = fixture().await;
    let source = database(&f, 20);
    f.sources.insert(&source).await.unwrap();
    let base = Utc::now();
    let mut ids = vec![];
    for n in 0..3 {
        let r = rotation(
            &source,
            RotationStatus::Succeeded,
            None,
            base + Duration::minutes(n),
        );
        ids.push(r.id);
        f.rotations.insert(&r, &[]).await.unwrap();
    }
    let page = f.rotations.list(source.id, 1, 2).await.unwrap();
    assert_eq!(page.total, 3);
    assert_eq!(
        page.items.iter().map(|r| r.id).collect::<Vec<_>>(),
        [ids[2], ids[1]]
    );
    let latest = f.rotations.latest_by_source().await.unwrap();
    assert_eq!(latest.len(), 1);
    assert_eq!(latest[0].id, ids[2]);
}

#[tokio::test]
async fn fontes_vencidas() {
    let f = fixture().await;
    let now = Utc::now();
    let mut due = database(&f, 20);
    due.schedule = Some(RotationSchedule {
        interval_days: 30,
        enabled: true,
        next_rotation_at: Some(now - Duration::minutes(1)),
    });
    let mut paused = database(&f, 22);
    paused.schedule = Some(RotationSchedule {
        interval_days: 30,
        enabled: false,
        next_rotation_at: Some(now - Duration::minutes(1)),
    });
    let mut future = database(&f, 23);
    future.schedule = Some(RotationSchedule {
        interval_days: 30,
        enabled: true,
        next_rotation_at: Some(now + Duration::days(1)),
    });
    for s in [&due, &paused, &future] {
        f.sources.insert(s).await.unwrap();
    }
    let ids: Vec<_> = f
        .sources
        .due(now)
        .await
        .unwrap()
        .into_iter()
        .map(|s| s.id)
        .collect();
    assert_eq!(ids, [due.id]);
}

#[tokio::test]
async fn reinicio_interrompe_rotacoes_em_andamento() {
    let f = fixture().await;
    let source = database(&f, 20);
    f.sources.insert(&source).await.unwrap();
    let b1 = binding(&source, f.api.id, "A");
    let b2 = binding(&source, f.api.id, "B");
    f.sources.insert_binding(&b1).await.unwrap();
    f.sources.insert_binding(&b2).await.unwrap();
    let r = rotation(&source, RotationStatus::Running, None, Utc::now());
    let mut written = item(&r, &b1);
    written.write_result = StepResult::Succeeded;
    let pending = item(&r, &b2);
    f.rotations
        .insert(&r, &[written.clone(), pending.clone()])
        .await
        .unwrap();

    assert_eq!(
        f.rotations.interrupt_unfinished(Utc::now()).await.unwrap(),
        1
    );
    let (rotation, items) = f.rotations.get(r.id).await.unwrap().unwrap();
    assert_eq!(rotation.status, RotationStatus::Interrupted);
    assert!(rotation.finished_at.is_some());
    assert_eq!(items[0].write_result, StepResult::Succeeded);
    assert_eq!(items[0].redeploy_result, StepResult::Interrupted);
    assert_eq!(items[1].write_result, StepResult::Interrupted);
    assert!(!f.rotations.has_active(source.id).await.unwrap());
}

#[tokio::test]
async fn remover_projeto_remove_fontes() {
    let f = fixture().await;
    let source = database(&f, 20);
    f.sources.insert(&source).await.unwrap();
    SqliteProjects::new(f.pool.clone())
        .delete(f.project.id)
        .await
        .unwrap();
    assert!(f.sources.list().await.unwrap().is_empty());
}

#[tokio::test]
async fn fonte_personalizada_persiste_gerador_e_permite_varias_variaveis() {
    let f = fixture().await;
    let custom = |var: &str| {
        SecretSource::new(
            f.project.id,
            f.env.id,
            var,
            SourceTarget::Custom {
                railway_service_id: rid(21),
                service_name: "Kerdos API".into(),
                variable_name: var.into(),
                generator: SecretGenerator {
                    length: 32,
                    charset: SecretCharset::Hex,
                },
            },
            Utc::now(),
        )
        .unwrap()
    };
    let jwt = custom("JWT_SECRET");
    f.sources.insert(&jwt).await.unwrap();
    f.sources.insert(&custom("API_KEY")).await.unwrap();
    assert!(matches!(
        f.sources.insert(&custom("JWT_SECRET")).await,
        Err(RepoError::Conflict(_))
    ));
    // Banco no mesmo serviço: outra fonte, sem conflito; o segundo banco conflita.
    f.sources.insert(&database(&f, 21)).await.unwrap();
    assert!(matches!(
        f.sources.insert(&database(&f, 21)).await,
        Err(RepoError::Conflict(_))
    ));
    let stored = f.sources.get(jwt.id).await.unwrap().unwrap();
    assert_eq!(stored.target, jwt.target);

    let r = rotation(&jwt, RotationStatus::Succeeded, None, Utc::now());
    f.rotations.insert(&r, &[]).await.unwrap();
    assert_eq!(
        f.rotations.get(r.id).await.unwrap().unwrap().0.target,
        jwt.target
    );
}
