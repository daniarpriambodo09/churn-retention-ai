import { neon } from '@neondatabase/serverless';
import { NextResponse } from 'next/server';

export async function GET() {
    try {
        if (!process.env.DATABASE_URL) {
            return NextResponse.json(
                { error: 'DATABASE_URL belum dikonfigurasi di frontend/.env.local' },
                { status: 500 }
            );
        }

        const sql = neon(process.env.DATABASE_URL);
        const rows = await sql`
      SELECT 
        c.*,
        rc.id AS campaign_id,
        rc.offer_summary,
        rc.email_subject,
        rc.email_body,
        rc.revision_count,
        rc.compliance_notes,
        rc.status AS campaign_status
      FROM customers c
      LEFT JOIN retention_campaigns rc ON c.id = rc.customer_id
      ORDER BY c.churn_probability DESC;
    `;
        return NextResponse.json(
            { customers: rows },
            { headers: { 'Cache-Control': 'no-store, max-age=0' } }
        );
    } catch (error: unknown) {
        console.error('[API /customers Error]:', error);
        const message = error instanceof Error ? error.message : 'Internal server error';
        return NextResponse.json({ error: message }, { status: 500 });
    }
}