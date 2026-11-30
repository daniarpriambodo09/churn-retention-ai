import json
import os
from dotenv import load_dotenv
import psycopg2
from psycopg2.extras import Json

load_dotenv()
DATABASE_URL = os.getenv("DATABASE_URL")

conn = psycopg2.connect(DATABASE_URL)
cur = conn.cursor()

# 1. Buat tabel customers dan retention_campaigns di Neon
cur.execute("""
CREATE TABLE IF NOT EXISTS customers (
    id VARCHAR(50) PRIMARY KEY,
    tenure_months INT,
    contract VARCHAR(50),
    monthly_charges FLOAT,
    internet_service VARCHAR(50),
    tech_support VARCHAR(20),
    churn_probability FLOAT,
    risk_level VARCHAR(20),
    shap_drivers JSONB
);

CREATE TABLE IF NOT EXISTS retention_campaigns (
    id SERIAL PRIMARY KEY,
    customer_id VARCHAR(50) UNIQUE REFERENCES customers(id) ON DELETE CASCADE,
    offer_summary TEXT,
    email_subject TEXT,
    email_body TEXT,
    revision_count INT DEFAULT 1,
    compliance_notes TEXT,
    status VARCHAR(30) DEFAULT 'PENDING_REVIEW',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
""")

# 2. Load hasil prediksi & SHAP dari high_risk_samples.json
with open("data/high_risk_samples.json", "r") as f:
  samples = json.load(f)

for item in samples:
  p = item["profile"]
  cur.execute(
      """
        INSERT INTO customers (
            id, tenure_months, contract, monthly_charges,
            internet_service, tech_support, churn_probability,
            risk_level, shap_drivers
        )
        VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)
        ON CONFLICT (id) DO UPDATE SET
            churn_probability = EXCLUDED.churn_probability,
            shap_drivers = EXCLUDED.shap_drivers;
    """,
      (
          item["customer_id"],
          p["tenure_months"],
          p["contract"],
          p["monthly_charges"],
          p["internet_service"],
          p["tech_support"],
          item["churn_probability"],
          item["risk_level"],
          Json(item["top_churn_drivers"]),
      ),
  )

conn.commit()
cur.close()
conn.close()
print(f"Berhasil mengunggah {len(samples)} pelanggan berisiko tinggi ke Neon DB!")