import Groq from 'groq-sdk';

const groq = new Groq({ apiKey: process.env.GROQ_API_KEY });

const COMPANY_POLICY = `
# Kebijakan Retensi Pelanggan & Batas Diskon Perusahaan
1. Batas Maksimal Diskon Berdasarkan Lama Berlangganan (Tenure):
   - Pelanggan baru (tenure < 6 bulan): Maksimal diskon 10% selama 3 bulan. Dilarang memberi diskon lebih dari 10%.
   - Pelanggan menengah (tenure 6 - 24 bulan): Maksimal diskon 20% selama 6 bulan, dengan syarat pelanggan bersedia beralih ke kontrak tahunan (One year atau Two year).
   - Pelanggan loyal (tenure > 24 bulan): Maksimal diskon 30% selama 6 bulan tanpa syarat perubahan kontrak.
2. Aturan Layanan Tambahan (Add-on):
   - Jika salah satu faktor risiko adalah ketiadaan TechSupport atau OnlineSecurity, agen boleh menawarkan Gratis TechSupport / OnlineSecurity selama 3 bulan.
   - Jika pelanggan sudah memiliki TechSupport = Yes, jangan tawarkan gratis TechSupport lagi.
3. Nada Komunikasi & Kepatuhan:
   - Dilarang menyebutkan istilah teknis internal seperti "SHAP", "skor risiko", atau "algoritma prediksi".
   - Gunakan format mata uang Dolar AS ($), misal $100.15 (jangan ubah ke Rupiah).
   - Gunakan nama pengirim "Tim Customer Success NexusTel" dan sapa pelanggan dengan "Pelanggan Yth." (hindari tanda kurung siku placeholder seperti [Nama Anda]).
`;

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

export async function runRetentionMultiAgent(customerData: Record<string, unknown>) {
    let revisionCount = 0;
    let isApproved = false;
    let auditNotes = '';
    let auditChecklist: AuditChecklistItem[] = [];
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
${COMPANY_POLICY}

${revisionCount > 1
                ? `⚠️ REVISI KE-${revisionCount}: Draf sebelumnya DITOLAK oleh Compliance Auditor dengan catatan:\n"${auditNotes}"\nPerbaiki penawaran dan email agar 100% mematuhi kebijakan!`
                : ''
            }

Kembalikan HANYA objek JSON valid dengan key: "offer_summary", "email_subject", "email_body".`;

        const stratRes = await groq.chat.completions.create({
            model: 'openai/gpt-oss-120b',
            temperature: 0.2,
            response_format: { type: 'json_object' },
            messages: [{ role: 'user', content: strategistPrompt }],
        });

        currentDraft = JSON.parse(stratRes.choices[0]?.message?.content || '{}');

        // 2. COMPLIANCE & MARGIN AUDITOR AGENT
        const auditorPrompt = `Kamu adalah Compliance & Margin Auditor yang sangat teliti.
Periksa apakah draf kampanye berikut melanggar aturan perusahaan atau tidak sesuai dengan profil pelanggan.

PROFIL PELANGGAN:
${JSON.stringify(customerData, null, 2)}

DRAF PENAWARAN & EMAIL:
${JSON.stringify(currentDraft, null, 2)}

ATURAN KEBIJAKAN:
${COMPANY_POLICY}

Periksa ketat:
1. Apakah persentase diskon & durasi sesuai tenure_months?
2. Apakah syarat kontrak tahunan dicantumkan jika tenure 6-24 bulan?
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
            model: 'openai/gpt-oss-120b',
            temperature: 0.1,
            response_format: { type: 'json_object' },
            messages: [{ role: 'user', content: auditorPrompt }],
        });

        const audit: AuditResult = JSON.parse(auditRes.choices[0]?.message?.content || '{}');
        isApproved = Boolean(audit.is_approved);
        auditNotes = audit.violation_notes || 'Lolos semua aturan';
        auditChecklist = Array.isArray(audit.checklist) ? audit.checklist : [];
    }

    return {
        draft: currentDraft,
        revision_count: revisionCount,
        is_approved: isApproved,
        compliance_notes: auditNotes,
        checklist: auditChecklist,
    };
}