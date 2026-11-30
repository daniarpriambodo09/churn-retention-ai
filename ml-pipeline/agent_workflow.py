import json
import os
from typing import Literal, TypedDict
from dotenv import load_dotenv
from langchain_groq import ChatGroq
from langgraph.graph import END, START, StateGraph
from pydantic import BaseModel, Field

load_dotenv()

# 1. Load Kebijakan Perusahaan
with open("policies/retention_policy.md", "r", encoding="utf-8") as f:
  COMPANY_POLICY = f.read()

# 2. Inisialisasi LLM Groq (Cepat & mendukung Structured Output)
llm = ChatGroq(model="openai/gpt-oss-120b", temperature=0.2)


# 3. Skema Output Terstruktur (Pydantic) agar tidak halusinasi format
class CampaignDraft(BaseModel):
  offer_summary: str = Field(
      description="Ringkasan penawaran promo, misal: Diskon 15% + Kontrak 1 Tahun"
  )
  email_subject: str = Field(description="Subjek email yang menarik")
  email_body: str = Field(description="Isi email personal untuk pelanggan")


class AuditResult(BaseModel):
  is_approved: bool = Field(
      description="True jika mematuhi semua aturan kebijakan, False jika melanggar"
  )
  violation_notes: str = Field(
      description="Alasan spesifik pelanggaran jika ditolak, atau 'Lolos semua aturan' jika disetujui"
  )


# 4. Definisi State LangGraph
class RetentionState(TypedDict):
  customer_data: dict
  draft: dict
  audit_notes: str
  is_approved: bool
  revision_count: int


# 5. Node 1: Retention Strategist Agent
def strategist_node(state: RetentionState):
  rev = state.get("revision_count", 0)
  feedback = state.get("audit_notes", "")

  prompt = f"""Kamu adalah Senior Customer Retention Strategist.
Tugasmu membuat penawaran retensi personal dan draf email untuk pelanggan berisiko churn berikut:

DATA PELANGGAN & AKAR MASALAH (SHAP):
{json.dumps(state['customer_data'], indent=2)}

KEBIJAKAN PROMO PERUSAHAAN (WAJIB DIPATUHI):
{COMPANY_POLICY}
"""
  if rev > 0 and feedback:
    prompt += f"\n⚠️ REVISI KE-{rev}: Drafmu sebelumnya DITOLAK oleh Compliance Auditor dengan catatan:\n'{feedback}'\nPerbaiki penawaran dan email agar 100% mematuhi kebijakan!"

  structured_strategist = llm.with_structured_output(CampaignDraft)
  result = structured_strategist.invoke(prompt)

  print(f"\n[Strategist Agent] Menyusun draf (Iterasi ke-{rev + 1})...")
  print(f"  -> Tawaran: {result.offer_summary}")

  return {"draft": result.model_dump(), "revision_count": rev + 1}


# 6. Node 2: Compliance & Margin Guardrail Agent
def compliance_node(state: RetentionState):
  prompt = f"""Kamu adalah Compliance & Margin Auditor yang sangat teliti.
Periksa apakah draf kampanye retensi berikut melanggar aturan perusahaan atau tidak masuk akal dengan profil pelanggan.

PROFIL PELANGGAN:
{json.dumps(state['customer_data']['profile'], indent=2)}

DRAF PENAWARAN & EMAIL:
{json.dumps(state['draft'], indent=2)}

ATURAN KEBIJAKAN PERUSAHAAN:
{COMPANY_POLICY}

Periksa ketat:
1. Apakah persentase diskon & durasi sesuai dengan lama berlangganan (tenure_months)?
2. Apakah syarat kontrak tahunan dicantumkan jika tenure 6-24 bulan?
3. Apakah menawarkan add-on yang sebenarnya sudah dimiliki pelanggan (misal TechSupport sudah Yes)?
4. Apakah email membocorkan kata 'SHAP', 'skor risiko', atau 'algoritma'?
"""
  structured_auditor = llm.with_structured_output(AuditResult)
  audit = structured_auditor.invoke(prompt)

  status_text = "APPROVED ✅" if audit.is_approved else "REJECTED ❌"
  print(f"[Compliance Auditor] Status: {status_text}")
  print(f"  -> Catatan: {audit.violation_notes}")

  return {
      "is_approved": audit.is_approved,
      "audit_notes": audit.violation_notes,
  }


# 7. Conditional Edge (Routing Loop)
def should_continue(state: RetentionState) -> Literal["strategist", "__end__"]:
  if state["is_approved"]:
    return "__end__"
  if state["revision_count"] >= 3:
    print(
        "[System Guardrail] Batas maksimal 3x revisi tercapai. Eskalasi ke"
        " review manual."
    )
    return "__end__"
  return "strategist"


# 8. Bangun Graf LangGraph
workflow = StateGraph(RetentionState)
workflow.add_node("strategist", strategist_node)
workflow.add_node("compliance", compliance_node)

workflow.add_edge(START, "strategist")
workflow.add_edge("strategist", "compliance")
workflow.add_conditional_edges(
    "compliance", should_continue, {"strategist": "strategist", "__end__": END}
)

retention_app = workflow.compile()

# 9. Uji Coba dengan Sampel Pertama dari train.py
if __name__ == "__main__":
  with open("data/high_risk_samples.json", "r") as f:
    samples = json.load(f)

  # Ambil pelanggan pertama (2754-SDJRD: tenure 8 bulan, TechSupport = Yes)
  target_customer = samples[0]
  print(
      f"=== Memproses Pelanggan: {target_customer['customer_id']} (Churn Prob:"
      f" {target_customer['churn_probability']*100:.1f}%) ==="
  )

  final_state = retention_app.invoke(
      {"customer_data": target_customer, "revision_count": 0}
  )

  print("\n=== HASIL AKHIR SIAP TAMPIL DI DASHBOARD ===")
  print(json.dumps(final_state["draft"], indent=2, ensure_ascii=False))