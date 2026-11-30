import json
import os
import joblib
import lightgbm as lgb
import matplotlib.pyplot as plt
import numpy as np
import pandas as pd
import shap
from sklearn.base import BaseEstimator, TransformerMixin
from sklearn.metrics import classification_report, roc_auc_score
from sklearn.model_selection import train_test_split
from sklearn.pipeline import Pipeline

os.makedirs('models', exist_ok=True)
os.makedirs('notebooks', exist_ok=True)


# =====================================================================
# 1. CUSTOM PREPROCESSING & FEATURE ENGINEERING TRANSFORMER
# =====================================================================
class TelcoFeatureEngineer(BaseEstimator, TransformerMixin):

  def __init__(self):
    self.addon_cols = [
        'OnlineSecurity',
        'OnlineBackup',
        'DeviceProtection',
        'TechSupport',
        'StreamingTV',
        'StreamingMovies',
    ]
    self.cat_cols_ = []

  def fit(self, X, y=None):
    df = self._transform_logic(X.copy())
    self.cat_cols_ = df.select_dtypes(
        include=['object', 'string', 'category']
    ).columns.tolist()
    return self

  def transform(self, X):
    df = self._transform_logic(X.copy())
    for col in self.cat_cols_:
      df[col] = df[col].astype('category')
    return df

  def _transform_logic(self, df):
    # A. Cleaning TotalCharges (kosong pada tenure == 0 diisi 0.0)
    df['TotalCharges'] = pd.to_numeric(
        df['TotalCharges'], errors='coerce'
    ).fillna(0.0)

    # B. Konsolidasi kategori redundan ('No internet/phone service' -> 'No')
    replace_map = {'No internet service': 'No', 'No phone service': 'No'}
    for col in self.addon_cols + ['MultipleLines']:
      if col in df.columns:
        df[col] = df[col].replace(replace_map)

    # C. Domain Feature Engineering
    # 1. Jumlah layanan add-on aktif (0 - 6)
    df['TotalAddonServices'] = (df[self.addon_cols] == 'Yes').sum(axis=1)

    # 2. Rata-rata pengeluaran historis per bulan
    df['AvgMonthlySpend'] = np.where(
        df['tenure'] > 0,
        df['TotalCharges'] / df['tenure'],
        df['MonthlyCharges'],
    )

    # 3. Price Shock Ratio (apakah tagihan saat ini naik dibanding rata-rata historis?)
    df['PriceShockRatio'] = np.where(
        df['AvgMonthlySpend'] > 0,
        df['MonthlyCharges'] / df['AvgMonthlySpend'],
        1.0,
    )

    # 4. Indikator Auto-Payment (pembayaran otomatis vs manual)
    df['HasAutoPay'] = (
        df['PaymentMethod'].str.contains('automatic', case=False, na=False)
    ).astype(int)

    return df


# =====================================================================
# 2. LOAD DATA & SPLIT
# =====================================================================
df = pd.read_csv('data/WA_Fn-UseC_-Telco-Customer-Churn.csv')
df['Churn'] = df['Churn'].map({'Yes': 1, 'No': 0})

customer_ids = df['customerID']
X = df.drop(columns=['customerID', 'Churn'])
y = df['Churn']

X_train, X_test, y_train, y_test, id_train, id_test = train_test_split(
    X, y, customer_ids, test_size=0.2, random_state=42, stratify=y
)

# =====================================================================
# 3. BANGUN & LATIH SCIKIT-LEARN PIPELINE
# =====================================================================
pipeline = Pipeline([
    ('preprocessor', TelcoFeatureEngineer()),
    (
        'classifier',
        lgb.LGBMClassifier(
            n_estimators=200,
            learning_rate=0.05,
            max_depth=5,
            class_weight='balanced',
            random_state=42,
            verbose=-1,
        ),
    ),
])

pipeline.fit(X_train, y_train)

# =====================================================================
# 4. EVALUASI & SHAP EXPLAINABILITY
# =====================================================================
preds_proba = pipeline.predict_proba(X_test)[:, 1]
preds_label = (preds_proba >= 0.5).astype(int)

print('=== Evaluasi Model dengan Feature Engineering ===')
print(f'ROC-AUC Score: {roc_auc_score(y_test, preds_proba):.4f}\n')
print(classification_report(y_test, preds_label))

# Transform X_test agar nama fitur baru muncul di SHAP
X_test_transformed = pipeline.named_steps['preprocessor'].transform(X_test)
lgb_model = pipeline.named_steps['classifier']

explainer = shap.TreeExplainer(lgb_model)
shap_values = explainer.shap_values(X_test_transformed)
sv = shap_values[1] if isinstance(shap_values, list) else shap_values

plt.figure(figsize=(10, 6))
shap.summary_plot(sv, X_test_transformed, show=False)
plt.title(
    'Top Factors Driving Customer Churn (with Engineered Features)',
    fontsize=12,
    pad=15,
)
plt.tight_layout()
plt.savefig('notebooks/shap_summary_plot.png', dpi=300)
plt.close()


# =====================================================================
# 5. EKSPOR PAYLOAD UNTUK AGENT AI
# =====================================================================
def build_customer_payload(idx_pos):
  cust_id = id_test.iloc[idx_pos]
  prob = float(preds_proba[idx_pos])
  row_features = X_test_transformed.iloc[idx_pos]
  row_shap = sv[idx_pos]

  top_indices = np.argsort(row_shap)[::-1][:3]
  top_reasons = []
  for i in top_indices:
    if row_shap[i] > 0:
      val = row_features.iloc[i]
      val_str = f'{val:.2f}' if isinstance(val, float) else str(val)
      top_reasons.append({
          'feature': X_test_transformed.columns[i],
          'value': val_str,
          'shap_impact': round(float(row_shap[i]), 3),
      })

  return {
      'customer_id': cust_id,
      'churn_probability': round(prob, 4),
      'risk_level': 'HIGH' if prob >= 0.7 else 'MEDIUM',
      'profile': {
          'tenure_months': int(row_features['tenure']),
          'contract': str(row_features['Contract']),
          'monthly_charges': float(row_features['MonthlyCharges']),
          'internet_service': str(row_features['InternetService']),
          'tech_support': str(row_features['TechSupport']),
          'total_addon_services': int(row_features['TotalAddonServices']),
          'price_shock_ratio': round(float(row_features['PriceShockRatio']), 2),
      },
      'top_churn_drivers': top_reasons,
  }


high_risk_indices = np.where(preds_proba >= 0.75)[0]
sample_payloads = [build_customer_payload(i) for i in high_risk_indices[:10]]

with open('data/high_risk_samples.json', 'w') as f:
  json.dump(sample_payloads, f, indent=2)

# Simpan satu file pipeline utuh (preprocessing + model sudah menyatu!)
joblib.dump(pipeline, 'models/churn_full_pipeline.joblib')
joblib.dump(explainer, 'models/churn_shap_explainer.joblib')

print('Pipeline lengkap berhasil disimpan ke models/churn_full_pipeline.joblib')
print('\nContoh 1 Pelanggan (dengan Fitur Baru):')
print(json.dumps(sample_payloads[0], indent=2))