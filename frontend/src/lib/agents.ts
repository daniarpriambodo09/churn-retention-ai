import Groq from 'groq-sdk';

const groq = new Groq({ apiKey: process.env.GROQ_API_KEY });

export const MODEL_ID = 'openai/gpt-oss-120b';

export interface PolicyConfig {
    new_max_discount: number;
    new_duration_months: number;
    mid_max_discount: number;
    mid_duration_months: number;
    mid_require_annual_contract: boolean;
    loyal_max_discount: number;
    loyal_duration_months: number;
}

export const DEFAULT_POLICY_CONFIG: PolicyConfig = {
    new_max_discount: 10,
    new_duration_months: 3,
    mid_max_discount: 20,
    mid_duration_months: 6,
    mid_require_annual_contract: true,
    loyal_max_discount: 30,
    loyal_duration_months: 6,
};

function buildCompanyPolicy(customPolicy?: Partial<PolicyConfig>): string {
    const p: PolicyConfig = { ...DEFAULT_POLICY_CONFIG, ...customPolicy };
    const midContractClause = p.mid_require_annual_contract
        ? 'dengan syarat pelanggan bersedia beralih ke kontrak tahunan (One year atau Two year)'
        : 'tanpa syarat perubahan kontrak';

    return `
# Kebijakan Retensi Pelanggan & Batas Diskon Perusahaan
1. Batas Maksimal Diskon Berdasarkan Lama Berlangganan (Tenure):
   - Pelanggan baru (tenure < 6 bulan): Maksimal diskon ${p.new_max_discount}% selama ${p.new_duration_months} bulan. Dilarang memberi diskon lebih dari ${p.new_max_discount}%.
   - Pelanggan menengah (tenure 6 - 24 bulan): Maksimal diskon ${p.mid_max_discount}% selama ${p.mid_duration_months} bulan, ${midContractClause}.
   - Pelanggan loyal (tenure > 24 bulan): Maksimal diskon ${p.loyal_max_discount}% selama ${p.loyal_duration_months} bulan tanpa syarat perubahan kontrak.
2. Aturan Layanan Tambahan (Add-on):
   - Jika salah satu faktor risiko adalah ketiadaan TechSupport atau OnlineSecurity, agen boleh menawarkan Gratis TechSupport / OnlineSecurity selama 3 bulan.
   - Jika pelanggan sudah memiliki TechSupport = Yes, jangan tawarkan gratis TechSupport lagi.
3. Nada Komunikasi & Kepatuhan:
   - Dilarang menyebutkan istilah teknis internal seperti "SHAP", "skor risiko", atau "algoritma prediksi".
   - Gunakan format mata uang Dolar AS ($), misal $100.15 (jangan ubah ke Rupiah).
   - Gunakan nama pengirim "Tim Customer Success NexusTel" dan sapa pelanggan dengan "Pelanggan Yth." (hindari tanda kurung siku placeholder seperti [Nama Anda]).
`;
}

export interface CampaignDraft {
    offer_summary: string;
    email_subject: string;
    email_body: string;
}

export interface AuditChecklistItem {
    rule: string;
    passed: boolean;
    detail: string;
}

export interface AuditResult {
    is_approved: boolean;
    violation_notes: string;
    checklist?: AuditChecklistItem[];
}

export interface AgentTelemetry {
    latency_ms: number;
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
    model: string;
    iterations: number;
}

export async function runRetentionMultiAgent(
    customerData: Record<string, unknown>,
    customPolicy?: Partial<PolicyConfig>
) {
    const startTime = performance.now();
    const policyText = buildCompanyPolicy(customPolicy);

    let revisionCount = 0;
    let isApproved = false;
    let auditNotes = '';
    let auditChecklist: AuditChecklistItem[] = [];
    let promptTokens = 0;
    let completionTokens = 0;
    let totalTokens = 0;

    let currentDraft: CampaignDraft = {
        offer_summary: '',
        email_subject: '',
        email_body: '',
    };

    while (!isApproved && revisionCount < 3) {
        revisionCount += 1;

        // 1. STRATEGIST AGENT
        const strategistPrompt = `Kamu adalah Senior Customer Retention Strategist.
Buat penawaran retensi personal dan draf email dalam bahasa Indonesia untuk pelanggan berikut:

DATA PELANGGAN & FAKTOR SHAP:
${JSON.stringify(customerData, null, 2)}

KEBIJAKAN PROMO PERUSAHAAN (WAJIB DIPATUHI):
${policyText}

${revisionCount > 1
                ? `⚠️ REVISI KE-${revisionCount}: Draf sebelumnya DITOLAK oleh Compliance Auditor dengan catatan:\n"${auditNotes}"\nPerbaiki penawaran dan email agar 100% mematuhi kebijakan!`
                : ''
            }

Kembalikan HANYA objek JSON valid dengan key: "offer_summary", "email_subject", "email_body".`;

        const stratRes = await groq.chat.completions.create({
            model: MODEL_ID,
            temperature: 0.2,
            response_format: { type: 'json_object' },
            messages: [{ role: 'user', content: strategistPrompt }],
        });

        promptTokens += stratRes.usage?.prompt_tokens ?? 0;
        completionTokens += stratRes.usage?.completion_tokens ?? 0;
        totalTokens += stratRes.usage?.total_tokens ?? 0;

        currentDraft = JSON.parse(stratRes.choices[0]?.message?.content || '{}');

        // 2. COMPLIANCE & MARGIN AUDITOR AGENT
        const auditorPrompt = `Kamu adalah Compliance & Margin Auditor yang sangat teliti.
Periksa apakah draf kampanye berikut melanggar aturan perusahaan atau tidak sesuai dengan profil pelanggan.

PROFIL PELANGGAN:
${JSON.stringify(customerData, null, 2)}

DRAF PENAWARAN & EMAIL:
${JSON.stringify(currentDraft, null, 2)}

ATURAN KEBIJAKAN:
${policyText}

Periksa ketat:
1. Apakah persentase diskon & durasi sesuai tenure_months?
2. Apakah syarat kontrak tahunan dicantumkan jika tenure 6-24 bulan (bila disyaratkan oleh kebijakan)?
3. Apakah menawarkan TechSupport gratis padahal tech_support sudah "Yes"?
4. Apakah email membocorkan kata "SHAP", "skor risiko", "algoritma", memakai mata uang Rupiah, atau memakai placeholder kurung siku []?

Kembalikan HANYA objek JSON valid dengan key:
- "is_approved" (boolean)
- "violation_notes" (string, ringkasan audit singkat)
- "checklist" (array berisi 4 objek pemeriksaan dengan key "rule", "passed" (boolean), dan "detail" (string)), mencakup:
  1. "Batas Diskon Tenure"
  2. "Syarat Komitmen Kontrak"
  3. "Anti-Redundansi Add-on"
  4. "Keamanan Istilah Internal"`;

        const auditRes = await groq.chat.completions.create({
            model: MODEL_ID,
            temperature: 0.1,
            response_format: { type: 'json_object' },
            messages: [{ role: 'user', content: auditorPrompt }],
        });

        promptTokens += auditRes.usage?.prompt_tokens ?? 0;
        completionTokens += auditRes.usage?.completion_tokens ?? 0;
        totalTokens += auditRes.usage?.total_tokens ?? 0;

        const audit: AuditResult = JSON.parse(auditRes.choices[0]?.message?.content || '{}');
        isApproved = Boolean(audit.is_approved);
        auditNotes = audit.violation_notes || 'Lolos semua aturan';
        auditChecklist = Array.isArray(audit.checklist) ? audit.checklist : [];
    }

    const latencyMs = Math.round(performance.now() - startTime);

    const telemetry: AgentTelemetry = {
        latency_ms: latencyMs,
        prompt_tokens: promptTokens,
        completion_tokens: completionTokens,
        total_tokens: totalTokens,
        model: MODEL_ID,
        iterations: revisionCount,
    };

    return {
        draft: currentDraft,
        revision_count: revisionCount,
        is_approved: isApproved,
        compliance_notes: auditNotes,
        checklist: auditChecklist,
        telemetry,
    };
}
