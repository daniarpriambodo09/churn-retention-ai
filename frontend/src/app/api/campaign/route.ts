import { neon } from '@neondatabase/serverless';
import { NextResponse } from 'next/server';
import { runRetentionMultiAgent } from '@/lib/agents';

// POST: Jalankan Multi-Agent untuk membuat draf retensi
export async function POST(request: Request) {
    try {
        if (!process.env.DATABASE_URL) {
            return NextResponse.json(
                { error: 'DATABASE_URL belum dikonfigurasi di frontend/.env.local' },
                { status: 500 }
            );
        }

        const { customer_id } = await request.json();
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

        const { customer_id, status } = await request.json();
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