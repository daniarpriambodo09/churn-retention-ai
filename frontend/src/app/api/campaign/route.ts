import { neon } from '@neondatabase/serverless';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { runRetentionMultiAgent } from '@/lib/agents';

const postSchema = z.object({
    customer_id: z.string().trim().min(1).max(50),
});

const patchSchema = z.object({
    customer_id: z.string().trim().min(1).max(50),
    status: z.enum(['APPROVED', 'PENDING_REVIEW']),
});

const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_REQUESTS = 5;
const ipRequestTimestamps = new Map<string, number[]>();

function getClientIp(request: Request): string {
    const forwardedFor = request.headers.get('x-forwarded-for');
    if (forwardedFor) {
        const firstIp = forwardedFor.split(',')[0]?.trim();
        if (firstIp) return firstIp;
    }
    return request.headers.get('x-real-ip')?.trim() || 'unknown';
}

function isRateLimited(ip: string): boolean {
    const now = Date.now();
    const recent = (ipRequestTimestamps.get(ip) ?? []).filter(
        (ts) => now - ts < RATE_LIMIT_WINDOW_MS
    );

    if (recent.length >= RATE_LIMIT_MAX_REQUESTS) {
        ipRequestTimestamps.set(ip, recent);
        return true;
    }

    recent.push(now);
    ipRequestTimestamps.set(ip, recent);
    return false;
}

// POST: Jalankan Multi-Agent untuk membuat draf retensi
export async function POST(request: Request) {
    try {
        const clientIp = getClientIp(request);
        if (isRateLimited(clientIp)) {
            return NextResponse.json(
                {
                    error:
                        'Batas percobaan tercapai. Silakan tunggu 1 menit sebelum menjalankan agen kembali.',
                },
                { status: 429 }
            );
        }

        if (!process.env.DATABASE_URL) {
            return NextResponse.json(
                { error: 'DATABASE_URL belum dikonfigurasi di frontend/.env.local' },
                { status: 500 }
            );
        }

        const body = await request.json();
        const parsed = postSchema.safeParse(body);
        if (!parsed.success) {
            return NextResponse.json(
                { error: 'Input tidak valid: customer_id wajib diisi (1-50 karakter).' },
                { status: 400 }
            );
        }

        const { customer_id } = parsed.data;
        const sql = neon(process.env.DATABASE_URL);

        const customers = await sql`SELECT * FROM customers WHERE id = ${customer_id}`;
        if (customers.length === 0) {
            return NextResponse.json({ error: 'Pelanggan tidak ditemukan' }, { status: 404 });
        }

        const customer = customers[0];
        const result = await runRetentionMultiAgent(customer);

        await sql`
      INSERT INTO retention_campaigns (
        customer_id, offer_summary, email_subject, email_body,
        revision_count, compliance_notes, status
      )
      VALUES (
        ${customer_id}, ${result.draft.offer_summary}, ${result.draft.email_subject},
        ${result.draft.email_body}, ${result.revision_count}, ${result.compliance_notes},
        'PENDING_REVIEW'
      )
      ON CONFLICT (customer_id) DO UPDATE SET
        offer_summary = EXCLUDED.offer_summary,
        email_subject = EXCLUDED.email_subject,
        email_body = EXCLUDED.email_body,
        revision_count = EXCLUDED.revision_count,
        compliance_notes = EXCLUDED.compliance_notes,
        status = 'PENDING_REVIEW';
    `;

        return NextResponse.json({ success: true, result });
    } catch (error: unknown) {
        console.error('[API /campaign Error]:', error);
        const message = error instanceof Error ? error.message : 'Internal server error';
        return NextResponse.json({ error: message }, { status: 500 });
    }
}

// PATCH: Human-in-the-Loop Approve
export async function PATCH(request: Request) {
    try {
        if (!process.env.DATABASE_URL) {
            return NextResponse.json(
                { error: 'DATABASE_URL belum dikonfigurasi di frontend/.env.local' },
                { status: 500 }
            );
        }

        const body = await request.json();
        const parsed = patchSchema.safeParse(body);
        if (!parsed.success) {
            return NextResponse.json(
                {
                    error:
                        'Input tidak valid: customer_id (1-50 karakter) dan status (APPROVED | PENDING_REVIEW) wajib sesuai.',
                },
                { status: 400 }
            );
        }

        const { customer_id, status } = parsed.data;
        const sql = neon(process.env.DATABASE_URL);

        await sql`
      UPDATE retention_campaigns
      SET status = ${status}
      WHERE customer_id = ${customer_id};
    `;

        return NextResponse.json({ success: true });
    } catch (error: unknown) {
        console.error('[API /campaign Error]:', error);
        const message = error instanceof Error ? error.message : 'Internal server error';
        return NextResponse.json({ error: message }, { status: 500 });
    }
}
