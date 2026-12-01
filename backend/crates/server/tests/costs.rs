//! Custos do ciclo atual com Railway falso: conversão, agrupamento, cache e falhas.

mod common;

use std::sync::Arc;
use std::time::Duration;

use application::costs::{CostsConfig, CostsService, ProjectCostStatus};
use application::error::AppError;
use application::railway::{BillingPeriod, RailwayError};
use application::testkit::ManualClock;
use chrono::{TimeZone, Utc};
use common::*;
use domain::costs::{UnitPrices, UsageMeasure};
use domain::credential::CredentialStatus;
use infrastructure::sqlite::{SqliteInventory, SqliteProjects};

/// Preços redondos para conferir as contas: 1 USD por unidade de CPU, 2 de memória,
/// 3 de rede, 4 de volume e 5 de backup.
fn prices() -> UnitPrices {
    UnitPrices {
        cpu_vcpu_minute: 1.0,
        memory_gb_minute: 2.0,
        network_egress_gb: 3.0,
        volume_gb_minute: 4.0,
        backup_gb_minute: 5.0,
    }
}

fn close(a: f64, b: f64) -> bool {
    (a - b).abs() < 1e-9
}

struct Costs {
    h: Harness,
    clock: Arc<ManualClock>,
    service: CostsService,
}

async fn costs() -> Costs {
    let h = harness().await;
    let clock = Arc::new(ManualClock::at(
        Utc.with_ymd_and_hms(2026, 11, 20, 12, 0, 0).unwrap(),
    ));
    let service = CostsService::new(
        Arc::new(SqliteProjects::new(h.pool.clone())),
        Arc::new(SqliteInventory::new(h.pool.clone())),
        h.credentials.clone(),
        h.railway.clone(),
        clock.clone(),
        CostsConfig {
            prices: prices(),
            cache_ttl: Duration::from_secs(300),
            max_concurrency: 2,
        },
    );
    Costs { h, clock, service }
}

/// Conta com token, projetos `loja` (1, com api@production importado) e `blog` (2).
async fn seeded() -> Costs {
    let c = costs().await;
    c.h.with_account().await;
    c.h.seed_loja();
    c.h.railway
        .add_project(2, "blog", Some(900))
        .add_environment(2, 30, "production", false)
        .add_service(2, 40, "site");
    let loja =
        c.h.projects
            .register(&rid::<String>(1), None)
            .await
            .unwrap()
            .id;
    c.h.inventory
        .import(
            loja,
            &[application::inventory::InstanceRef {
                environment_id: rid(10),
                service_id: rid(20),
            }],
        )
        .await
        .unwrap();
    c.h.projects
        .register(&rid::<String>(2), None)
        .await
        .unwrap();
    c
}

fn uso_padrao(c: &Costs) {
    c.h.railway
        // loja: api 3 (cpu) + 2×2 (mem) = 7; serviço 99 fora do inventário: 4×0,5 = 2.
        .with_usage(1, Some(20), UsageMeasure::Cpu, 3.0)
        .with_usage(1, Some(20), UsageMeasure::Memory, 2.0)
        .with_usage(1, Some(99), UsageMeasure::Disk, 0.5)
        .with_estimate(1, UsageMeasure::Cpu, 10.0)
        .with_estimate(1, UsageMeasure::Backup, 1.0)
        // blog: rede 3×1 = 3, sem serviço; estimativa 3×2 = 6.
        .with_usage(2, None, UsageMeasure::NetworkEgress, 1.0)
        .with_estimate(2, UsageMeasure::NetworkEgress, 2.0);
}

fn usage_calls(c: &Costs) -> usize {
    c.h.railway
        .calls()
        .iter()
        .filter(|call| call.starts_with("project_usage"))
        .count()
}

#[tokio::test]
async fn totais_somam_projetos_e_ordenam_por_custo() {
    let c = seeded().await;
    uso_padrao(&c);

    let report = c.service.report(false).await.unwrap();
    assert_eq!(report.currency, "USD");
    assert!(!report.stale && !report.incomplete);
    let names: Vec<_> = report.projects.iter().map(|p| p.name.as_str()).collect();
    assert_eq!(names, ["loja", "blog"]);

    let loja = &report.projects[0];
    assert!(close(loja.current, 9.0));
    assert!(close(loja.estimated, 15.0));
    assert!(close(loja.by_resource.cpu, 3.0));
    assert!(close(loja.by_resource.memory, 4.0));
    assert!(close(loja.by_resource.volume, 2.0));

    assert!(close(report.totals.current, 12.0));
    assert!(close(report.totals.estimated, 21.0));
    assert!(close(report.totals.by_resource.network, 3.0));
}

#[tokio::test]
async fn servicos_do_projeto_incluem_os_nao_gerenciados() {
    let c = seeded().await;
    uso_padrao(&c);

    let report = c.service.report(false).await.unwrap();
    let loja = &report.projects[0];
    assert_eq!(loja.services.len(), 2);
    let api = &loja.services[0];
    assert_eq!(api.name.as_deref(), Some("api"));
    assert!(api.managed && api.service_id.is_some());
    assert!(close(api.current, 7.0));
    let other = &loja.services[1];
    assert!(!other.managed);
    assert_eq!(other.railway_service_id, Some(rid(99)));
    assert!(close(other.current, 2.0));
    let sum: f64 = loja.services.iter().map(|s| s.current).sum();
    assert!(close(sum, loja.current));

    let blog = &report.projects[1];
    assert_eq!(blog.services.len(), 1);
    assert!(blog.services[0].railway_service_id.is_none());
}

#[tokio::test]
async fn projeto_sem_uso_custa_zero() {
    let c = seeded().await;
    let report = c.service.report(false).await.unwrap();
    assert_eq!(report.projects.len(), 2);
    for p in &report.projects {
        assert_eq!(p.status, ProjectCostStatus::Ok);
        assert!(close(p.current, 0.0) && close(p.estimated, 0.0));
        assert!(p.services.is_empty());
    }
    assert!(!report.incomplete);
}

#[tokio::test]
async fn sem_projetos_devolve_relatorio_vazio_sem_chamar_o_railway() {
    let c = costs().await;
    c.h.with_account().await;
    let report = c.service.report(false).await.unwrap();
    assert!(report.projects.is_empty());
    assert!(report.period.is_none());
    assert_eq!(usage_calls(&c), 0);
}

#[tokio::test]
async fn leitura_dentro_do_cache_nao_chama_o_railway() {
    let c = seeded().await;
    uso_padrao(&c);

    let first = c.service.report(false).await.unwrap();
    assert_eq!(usage_calls(&c), 2);
    c.clock.set(first.read_at + chrono::Duration::seconds(299));
    let second = c.service.report(false).await.unwrap();
    assert_eq!(usage_calls(&c), 2);
    assert_eq!(second.read_at, first.read_at);

    // Vencido o intervalo, relê.
    c.clock.set(first.read_at + chrono::Duration::seconds(301));
    let third = c.service.report(false).await.unwrap();
    assert_eq!(usage_calls(&c), 4);
    assert!(third.read_at > first.read_at);
}

#[tokio::test]
async fn atualizacao_forcada_ignora_o_cache() {
    let c = seeded().await;
    let first = c.service.report(false).await.unwrap();
    c.clock.set(first.read_at + chrono::Duration::seconds(10));
    let forced = c.service.report(true).await.unwrap();
    assert_eq!(usage_calls(&c), 4);
    assert!(forced.read_at > first.read_at);
}

#[tokio::test]
async fn falha_de_um_projeto_marca_so_ele_como_indisponivel() {
    let c = seeded().await;
    uso_padrao(&c);
    c.h.railway
        .fail_usage(2, RailwayError::Unavailable("simulado".into()));

    let report = c.service.report(false).await.unwrap();
    assert!(report.incomplete);
    let blog = report.projects.iter().find(|p| p.name == "blog").unwrap();
    assert_eq!(blog.status, ProjectCostStatus::Unavailable);
    assert_eq!(blog.error.as_ref().unwrap().code, "railway_unavailable");
    let loja = report.projects.iter().find(|p| p.name == "loja").unwrap();
    assert_eq!(loja.status, ProjectCostStatus::Ok);
    // Totais cobrem só os projetos lidos.
    assert!(close(report.totals.current, 9.0));
}

#[tokio::test]
async fn falha_total_com_cache_devolve_leitura_anterior_desatualizada() {
    let c = seeded().await;
    uso_padrao(&c);
    let first = c.service.report(false).await.unwrap();

    c.h.railway.set_unavailable(true);
    c.clock.set(first.read_at + chrono::Duration::seconds(30));
    let report = c.service.report(true).await.unwrap();
    assert!(report.stale);
    assert_eq!(report.read_at, first.read_at);
    assert_eq!(report.error.as_ref().unwrap().code, "railway_unavailable");
    assert!(close(report.totals.current, first.totals.current));
}

#[tokio::test]
async fn falha_total_sem_cache_responde_com_o_erro() {
    let c = seeded().await;
    c.h.railway.fail_usage(
        1,
        RailwayError::RateLimited {
            retry_after_secs: 30,
        },
    );
    c.h.railway.fail_usage(
        2,
        RailwayError::RateLimited {
            retry_after_secs: 30,
        },
    );
    let err = c.service.report(false).await.unwrap_err();
    assert_eq!(err, AppError::RateLimited(30));
}

#[tokio::test]
async fn sem_credencial_integracao_nao_configurada() {
    let c = costs().await;
    let err = c.service.report(false).await.unwrap_err();
    assert_eq!(err, AppError::IntegrationNotConfigured);
}

#[tokio::test]
async fn token_recusado_em_todos_os_projetos_invalida_a_credencial() {
    let c = seeded().await;
    c.h.railway.fail_usage(1, RailwayError::Unauthorized);
    c.h.railway.fail_usage(2, RailwayError::Unauthorized);

    let err = c.service.report(false).await.unwrap_err();
    assert_eq!(err, AppError::CredentialInvalid);
    let credential = c.h.credentials.current().await.unwrap().unwrap();
    assert_eq!(credential.status, CredentialStatus::Invalid);
}

#[tokio::test]
async fn periodo_de_cobranca_quando_disponivel() {
    let c = seeded().await;
    let period = BillingPeriod {
        start: Utc.with_ymd_and_hms(2026, 11, 1, 0, 0, 0).unwrap(),
        end: Utc.with_ymd_and_hms(2026, 12, 1, 0, 0, 0).unwrap(),
    };
    c.h.railway.with_billing_period(900, period);
    let report = c.service.report(false).await.unwrap();
    assert_eq!(report.period, Some(period));
}

#[tokio::test]
async fn periodo_indisponivel_nao_falha_nem_invalida_a_credencial() {
    let c = seeded().await;
    uso_padrao(&c);
    // O falso responde "não autorizado" quando não há período cadastrado.
    let report = c.service.report(false).await.unwrap();
    assert!(report.period.is_none());
    assert!(close(report.totals.current, 12.0));
    let credential = c.h.credentials.current().await.unwrap().unwrap();
    assert_eq!(credential.status, CredentialStatus::Valid);
}
