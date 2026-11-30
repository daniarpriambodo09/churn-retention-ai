export interface SimulatedProfileInput {
  tenure_months: number;
  monthly_charges: number;
  contract: 'Month-to-month' | 'One year' | 'Two year';
  internet_service: 'Fiber optic' | 'DSL' | 'No';
  tech_support: 'Yes' | 'No';
  online_security?: 'Yes' | 'No';
}

export interface ScoredShapDriver {
  feature: string;
  value: string | number;
  shap_impact: number;
}

export interface ChurnScoreResult {
  churn_probability: number;
  risk_level: 'HIGH' | 'MEDIUM' | 'LOW';
  shap_drivers: ScoredShapDriver[];
}

function sigmoid(z: number): number {
  return 1 / (1 + Math.exp(-z));
}

/**
 * Calibrated client/server-safe churn scoring approximation based on LightGBM
 * feature weights (Contract, tenure, MonthlyCharges, InternetService, TechSupport, OnlineSecurity).
 */
export function scoreCustomerProfile(input: SimulatedProfileInput): ChurnScoreResult {
  const baseIntercept = -0.75;

  const contractImpact =
    input.contract === 'Month-to-month'
      ? 1.105
      : input.contract === 'One year'
        ? -0.45
        : -1.15;

  // Shorter tenure increases churn risk; longer tenure reduces it
  const tenureImpact = Number(
    (0.85 - Math.min(input.tenure_months, 72) * 0.028).toFixed(3)
  );

  // Higher monthly charges increase churn risk
  const chargesImpact = Number(
    (((input.monthly_charges - 55) / 65) * 0.75).toFixed(3)
  );

  const internetImpact =
    input.internet_service === 'Fiber optic'
      ? 0.44
      : input.internet_service === 'DSL'
        ? -0.15
        : -0.85;

  const techSupportImpact =
    input.internet_service === 'No'
      ? -0.15
      : input.tech_support === 'No'
        ? 0.38
        : -0.28;

  const onlineSecurity = input.online_security ?? input.tech_support;
  const securityImpact =
    input.internet_service === 'No'
      ? -0.1
      : onlineSecurity === 'No'
        ? 0.26
        : -0.22;

  const totalLogit =
    baseIntercept +
    contractImpact +
    tenureImpact +
    chargesImpact +
    internetImpact +
    techSupportImpact +
    securityImpact;

  const rawProb = sigmoid(totalLogit);
  const churn_probability = Number(Math.min(0.985, Math.max(0.02, rawProb)).toFixed(4));

  const risk_level: 'HIGH' | 'MEDIUM' | 'LOW' =
    churn_probability >= 0.65 ? 'HIGH' : churn_probability >= 0.35 ? 'MEDIUM' : 'LOW';

  const allDrivers: ScoredShapDriver[] = [
    { feature: 'Contract', value: input.contract, shap_impact: contractImpact },
    { feature: 'MonthlyCharges', value: input.monthly_charges.toFixed(2), shap_impact: chargesImpact },
    { feature: 'tenure', value: input.tenure_months, shap_impact: tenureImpact },
    { feature: 'InternetService', value: input.internet_service, shap_impact: internetImpact },
    { feature: 'TechSupport', value: input.tech_support, shap_impact: techSupportImpact },
  ];

  // Prioritize top 3 drivers with highest impact magnitude (preferring positive risk drivers first)
  const shap_drivers = [...allDrivers]
    .sort((a, b) => b.shap_impact - a.shap_impact)
    .slice(0, 3);

  return {
    churn_probability,
    risk_level,
    shap_drivers,
  };
}
