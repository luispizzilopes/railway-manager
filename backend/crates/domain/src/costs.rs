//! Custos de uso do Railway: medidas devolvidas pela API, preços unitários e a
//! conversão de quantidades em dólares, como faz a página *Usage* do Railway.

use serde::Serialize;

/// Minutos num mês de cobrança, usado para converter preços mensais em por minuto.
const MINUTES_PER_MONTH: f64 = 30.0 * 24.0 * 60.0;

/// Medidas de uso consultadas, nas unidades do Railway.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum UsageMeasure {
    /// vCPU-minuto (`CPU_USAGE`).
    Cpu,
    /// GB-minuto de memória (`MEMORY_USAGE_GB`).
    Memory,
    /// GB de tráfego de saída (`NETWORK_TX_GB`).
    NetworkEgress,
    /// GB-minuto de volume (`DISK_USAGE_GB`).
    Disk,
    /// GB-minuto de backup de volume (`BACKUP_USAGE_GB`).
    Backup,
}

impl UsageMeasure {
    pub const ALL: [Self; 5] = [
        Self::Cpu,
        Self::Memory,
        Self::NetworkEgress,
        Self::Disk,
        Self::Backup,
    ];
}

/// Quantidade de uma medida, opcionalmente atribuída a um serviço (ID do Railway).
#[derive(Debug, Clone, PartialEq)]
pub struct UsageAmount<S> {
    pub measure: UsageMeasure,
    pub value: f64,
    pub service: Option<S>,
}

/// Preço em USD por unidade de cada medida.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct UnitPrices {
    pub cpu_vcpu_minute: f64,
    pub memory_gb_minute: f64,
    pub network_egress_gb: f64,
    pub volume_gb_minute: f64,
    pub backup_gb_minute: f64,
}

impl Default for UnitPrices {
    /// Preços públicos do Railway: US$ 20/vCPU/mês, US$ 10/GB de RAM/mês,
    /// US$ 0,05/GB de saída e US$ 0,15/GB/mês de volume e de backup.
    fn default() -> Self {
        Self {
            cpu_vcpu_minute: 20.0 / MINUTES_PER_MONTH,
            memory_gb_minute: 10.0 / MINUTES_PER_MONTH,
            network_egress_gb: 0.05,
            volume_gb_minute: 0.15 / MINUTES_PER_MONTH,
            backup_gb_minute: 0.15 / MINUTES_PER_MONTH,
        }
    }
}

impl UnitPrices {
    pub fn price(&self, measure: UsageMeasure) -> f64 {
        match measure {
            UsageMeasure::Cpu => self.cpu_vcpu_minute,
            UsageMeasure::Memory => self.memory_gb_minute,
            UsageMeasure::NetworkEgress => self.network_egress_gb,
            UsageMeasure::Disk => self.volume_gb_minute,
            UsageMeasure::Backup => self.backup_gb_minute,
        }
    }

    /// Valor em USD de `value` unidades de `measure`.
    pub fn cost(&self, measure: UsageMeasure, value: f64) -> f64 {
        self.price(measure) * value
    }
}

/// Valores em USD por recurso; volume soma disco e backup.
#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize)]
pub struct ResourceBreakdown {
    pub cpu: f64,
    pub memory: f64,
    pub network: f64,
    pub volume: f64,
}

impl ResourceBreakdown {
    pub fn add(&mut self, measure: UsageMeasure, usd: f64) {
        match measure {
            UsageMeasure::Cpu => self.cpu += usd,
            UsageMeasure::Memory => self.memory += usd,
            UsageMeasure::NetworkEgress => self.network += usd,
            UsageMeasure::Disk | UsageMeasure::Backup => self.volume += usd,
        }
    }

    pub fn merge(&mut self, other: &Self) {
        self.cpu += other.cpu;
        self.memory += other.memory;
        self.network += other.network;
        self.volume += other.volume;
    }

    pub fn total(&self) -> f64 {
        self.cpu + self.memory + self.network + self.volume
    }

    /// Converte quantidades em USD e as acumula por recurso.
    pub fn from_usage<'a, S: 'a>(
        prices: &UnitPrices,
        amounts: impl IntoIterator<Item = &'a UsageAmount<S>>,
    ) -> Self {
        let mut breakdown = Self::default();
        for a in amounts {
            breakdown.add(a.measure, prices.cost(a.measure, a.value));
        }
        breakdown
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn close(a: f64, b: f64) -> bool {
        (a - b).abs() < 1e-9
    }

    #[test]
    fn cpu_um_mes_inteiro_custa_o_preco_mensal() {
        let prices = UnitPrices::default();
        // 1 vCPU durante 30 dias = 43.200 vCPU-minutos.
        let usd = prices.cost(UsageMeasure::Cpu, 43_200.0);
        assert!(close(usd, 43_200.0 * prices.cpu_vcpu_minute));
        assert!(close(usd, 20.0));
    }

    #[test]
    fn precos_padrao_por_medida() {
        let p = UnitPrices::default();
        assert!(close(p.cost(UsageMeasure::Memory, 43_200.0), 10.0));
        assert!(close(p.cost(UsageMeasure::NetworkEgress, 10.0), 0.5));
        assert!(close(p.cost(UsageMeasure::Disk, 43_200.0), 0.15));
        assert!(close(p.cost(UsageMeasure::Backup, 43_200.0), 0.15));
    }

    #[test]
    fn disco_e_backup_somam_em_volume() {
        let p = UnitPrices {
            cpu_vcpu_minute: 1.0,
            memory_gb_minute: 2.0,
            network_egress_gb: 3.0,
            volume_gb_minute: 4.0,
            backup_gb_minute: 5.0,
        };
        let amounts: Vec<UsageAmount<()>> = UsageMeasure::ALL
            .iter()
            .map(|&measure| UsageAmount {
                measure,
                value: 1.0,
                service: None,
            })
            .collect();
        let b = ResourceBreakdown::from_usage(&p, &amounts);
        assert_eq!(
            b,
            ResourceBreakdown {
                cpu: 1.0,
                memory: 2.0,
                network: 3.0,
                volume: 9.0,
            }
        );
        assert!(close(b.total(), 15.0));
    }

    #[test]
    fn merge_acumula() {
        let mut a = ResourceBreakdown {
            cpu: 1.0,
            ..Default::default()
        };
        a.merge(&ResourceBreakdown {
            cpu: 2.0,
            volume: 0.5,
            ..Default::default()
        });
        assert!(close(a.cpu, 3.0));
        assert!(close(a.total(), 3.5));
    }
}
