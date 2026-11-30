'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  Clock,
  Cpu,
  Database,
  DollarSign,
  FileCheck,
  Loader2,
  Mail,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldCheck,
  SlidersHorizontal,
  Users,
  X,
} from 'lucide-react';

interface ShapDriver {
  feature: string;
  value: string | number;
  shap_impact: number;
}

type CampaignStatus = 'PENDING_REVIEW' | 'APPROVED' | null | undefined;

interface AuditChecklistItem {
  rule: string;
  passed: boolean;
  detail: string;
}

interface CustomerRecord {
  id: string;
  tenure_months: number;
  contract: string;
  monthly_charges: number;
  internet_service: string;
  tech_support: string;
  churn_probability: number;
  risk_level: string;
  shap_drivers: ShapDriver[] | string | null;
  campaign_id?: number | null;
  offer_summary?: string | null;
  email_subject?: string | null;
  email_body?: string | null;
  revision_count?: number | null;
  compliance_notes?: string | null;
  campaign_status?: CampaignStatus;
  audit_checklist?: AuditChecklistItem[] | null;
}

interface CampaignApiResponse {
  success?: boolean;
  error?: string;
  result?: {
    draft: {
      offer_summary: string;
      email_subject: string;
      email_body: string;
    };
    revision_count: number;
    is_approved: boolean;
    compliance_notes: string;
    checklist?: AuditChecklistItem[];
  };
}

function parseShapDrivers(raw: CustomerRecord['shap_drivers']): ShapDriver[] {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw;
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

function formatCurrency(amount: number): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount);
}

function formatProbability(prob: number): string {
  return `${(prob * 100).toFixed(1)}%`;
}

function CampaignStatusBadge({ status }: { status: CampaignStatus }) {
  if (status === 'APPROVED') {
    return (
      <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700">
        <span className="h-1.5 w-1.5 rounded-full bg-emerald-600" />
        Approved
      </span>
    );
  }
  if (status === 'PENDING_REVIEW') {
    return (
      <span className="inline-flex items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-700">
        <span className="h-1.5 w-1.5 rounded-full bg-amber-600" />
        Pending Review
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-md border border-zinc-200 bg-zinc-50 px-2 py-0.5 text-[11px] font-medium text-zinc-500">
      No Draft
    </span>
  );
}

function DashboardSkeleton() {
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div
            key={i}
            className="h-[88px] animate-pulse rounded-lg border border-zinc-200 bg-white p-4"
          >
            <div className="h-3 w-28 rounded bg-zinc-100" />
            <div className="mt-3 h-6 w-20 rounded bg-zinc-200" />
          </div>
        ))}
      </div>
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className="h-[620px] animate-pulse rounded-lg border border-zinc-200 bg-white lg:col-span-5" />
        <div className="h-[620px] animate-pulse rounded-lg border border-zinc-200 bg-white lg:col-span-7" />
      </div>
    </div>
  );
}

export default function RetentionOpsDashboard() {
  const [customers, setCustomers] = useState<CustomerRecord[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [dbConnected, setDbConnected] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [generatingId, setGeneratingId] = useState<string | null>(null);
  const [agentStep, setAgentStep] = useState<number>(1);
  const [approvingId, setApprovingId] = useState<string | null>(null);

  const loadCustomersData = useCallback(async () => {
    const res = await fetch('/api/customers', { cache: 'no-store' });
    const data = await res.json();

    if (!res.ok) {
      throw new Error(data.error || 'Failed to fetch customer queue');
    }

    const list: CustomerRecord[] = (data.customers || []).sort(
      (a: CustomerRecord, b: CustomerRecord) =>
        Number(b.churn_probability) - Number(a.churn_probability)
    );

    setCustomers(list);
    setDbConnected(true);
    setSelectedId((prev) => {
      if (prev && list.some((c) => c.id === prev)) return prev;
      return list.length > 0 ? list[0].id : null;
    });
  }, []);

  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    setErrorMsg(null);
    try {
      await loadCustomersData();
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : 'Unable to connect to Neon DB';
      setErrorMsg(message);
      setDbConnected(false);
    } finally {
      setRefreshing(false);
    }
  }, [loadCustomersData]);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        await loadCustomersData();
      } catch (err: unknown) {
        if (!active) return;
        const message =
          err instanceof Error ? err.message : 'Unable to connect to Neon DB';
        setErrorMsg(message);
        setDbConnected(false);
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [loadCustomersData]);

  // Advance step indicator smoothly while multi-agent pipeline runs
  useEffect(() => {
    if (!generatingId) return;
    const timer1 = setTimeout(() => setAgentStep(2), 1600);
    const timer2 = setTimeout(() => setAgentStep(3), 3800);
    return () => {
      clearTimeout(timer1);
      clearTimeout(timer2);
    };
  }, [generatingId]);

  const selectedCustomer = useMemo(
    () => customers.find((c) => c.id === selectedId) ?? null,
    [customers, selectedId]
  );

  const shapDrivers = useMemo(
    () => (selectedCustomer ? parseShapDrivers(selectedCustomer.shap_drivers) : []),
    [selectedCustomer]
  );

  const maxShapImpact = useMemo(() => {
    if (shapDrivers.length === 0) return 1;
    const maxVal = Math.max(...shapDrivers.map((d) => Math.abs(Number(d.shap_impact) || 0)));
    return maxVal > 0 ? maxVal : 1;
  }, [shapDrivers]);

  const kpis = useMemo(() => {
    const totalQueue = customers.length;
    const avgProb =
      totalQueue > 0
        ? customers.reduce((sum, c) => sum + Number(c.churn_probability || 0), 0) /
          totalQueue
        : 0;
    const revenueAtRisk = customers.reduce(
      (sum, c) => sum + Number(c.monthly_charges || 0),
      0
    );
    const approvedCount = customers.filter(
      (c) => c.campaign_status === 'APPROVED'
    ).length;

    return {
      totalQueue,
      avgProb,
      revenueAtRisk,
      approvedCount,
    };
  }, [customers]);

  const handleRunAgent = async (customerId: string) => {
    setAgentStep(1);
    setGeneratingId(customerId);
    setErrorMsg(null);

    try {
      const res = await fetch('/api/campaign', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ customer_id: customerId }),
      });
      const data: CampaignApiResponse = await res.json();

      if (!res.ok || !data.result) {
        throw new Error(data.error || 'Multi-agent campaign generation failed');
      }

      const { draft, revision_count, compliance_notes, checklist } = data.result;

      setCustomers((prev) =>
        prev.map((c) =>
          c.id === customerId
            ? {
                ...c,
                offer_summary: draft.offer_summary,
                email_subject: draft.email_subject,
                email_body: draft.email_body,
                revision_count,
                compliance_notes,
                audit_checklist: checklist ?? null,
                campaign_status: 'PENDING_REVIEW',
              }
            : c
        )
      );
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : 'Failed to generate retention campaign';
      setErrorMsg(message);
    } finally {
      setGeneratingId(null);
    }
  };

  const handleApproveCampaign = async (customerId: string) => {
    setApprovingId(customerId);
    setErrorMsg(null);

    // Optimistic update
    const previousCustomers = customers;
    setCustomers((prev) =>
      prev.map((c) =>
        c.id === customerId ? { ...c, campaign_status: 'APPROVED' } : c
      )
    );

    try {
      const res = await fetch('/api/campaign', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ customer_id: customerId, status: 'APPROVED' }),
      });
      const data = await res.json();

      if (!res.ok) {
        throw new Error(data.error || 'Failed to approve campaign');
      }
    } catch (err: unknown) {
      // Rollback on failure
      setCustomers(previousCustomers);
      const message =
        err instanceof Error ? err.message : 'Failed to approve campaign';
      setErrorMsg(message);
    } finally {
      setApprovingId(null);
    }
  };

  const isGeneratingSelected =
    selectedCustomer !== null && generatingId === selectedCustomer.id;
  const isApprovingSelected =
    selectedCustomer !== null && approvingId === selectedCustomer.id;

  return (
    <div className="min-h-screen bg-[#FAFAFA] font-sans text-zinc-950">
      {/* 1. Top Header Bar (56px) */}
      <header className="sticky top-0 z-20 h-14 border-b border-zinc-200 bg-white">
        <div className="mx-auto flex h-full max-w-[1440px] items-center justify-between px-4 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-7 w-7 items-center justify-center rounded-md border border-zinc-200 bg-zinc-50">
              <Activity className="h-4 w-4 text-zinc-950" />
            </div>
            <div className="flex items-center gap-2.5">
              <h1 className="text-sm font-semibold tracking-tight text-zinc-950">
                NexusTel Retention Ops
              </h1>
              <span className="hidden rounded-md border border-zinc-200 bg-zinc-50 px-2 py-0.5 font-mono text-[11px] font-medium text-zinc-600 sm:inline-block">
                LightGBM v1.0 · ROC-AUC 0.84
              </span>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <div className="flex items-center gap-1.5 rounded-md border border-zinc-200 bg-white px-2.5 py-1 text-xs font-medium text-zinc-600">
              <Database className="h-3.5 w-3.5 text-zinc-400" />
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  dbConnected ? 'bg-emerald-600' : 'bg-rose-600'
                }`}
              />
              <span className="hidden sm:inline">
                {dbConnected ? 'Neon DB Connected' : 'DB Disconnected'}
              </span>
            </div>

            <button
              type="button"
              onClick={handleRefresh}
              disabled={refreshing || loading}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-zinc-200 bg-white px-3 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-50 hover:text-zinc-950 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`}
              />
              <span>Refresh</span>
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1440px] px-4 py-5 sm:px-6">
        {/* Error Banner */}
        {errorMsg && (
          <div className="mb-4 flex items-center justify-between gap-3 rounded-lg border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-700">
            <div className="flex items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0 text-rose-600" />
              <span>{errorMsg}</span>
            </div>
            <button
              type="button"
              onClick={() => setErrorMsg(null)}
              className="rounded p-0.5 text-rose-500 hover:bg-rose-100 hover:text-rose-700"
              aria-label="Dismiss error"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {loading ? (
          <DashboardSkeleton />
        ) : (
          <div className="space-y-5">
            {/* 2. KPI Summary Strip */}
            <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-lg border border-zinc-200 bg-white p-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-zinc-500">
                    High-Risk Queue
                  </span>
                  <Users className="h-4 w-4 text-zinc-400" />
                </div>
                <div className="mt-2 flex items-baseline gap-2">
                  <span className="text-2xl font-semibold tracking-tight text-zinc-950 tabular-nums">
                    {kpis.totalQueue}
                  </span>
                  <span className="text-xs text-zinc-500">customers</span>
                </div>
              </div>

              <div className="rounded-lg border border-zinc-200 bg-white p-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-zinc-500">
                    Avg. Churn Probability
                  </span>
                  <Activity className="h-4 w-4 text-rose-600" />
                </div>
                <div className="mt-2 flex items-baseline gap-2">
                  <span className="text-2xl font-semibold tracking-tight text-zinc-950 tabular-nums">
                    {formatProbability(kpis.avgProb)}
                  </span>
                  <span className="rounded bg-rose-50 px-1.5 py-0.5 text-[11px] font-medium text-rose-600">
                    High Risk
                  </span>
                </div>
              </div>

              <div className="rounded-lg border border-zinc-200 bg-white p-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-zinc-500">
                    Monthly Revenue at Risk
                  </span>
                  <DollarSign className="h-4 w-4 text-zinc-400" />
                </div>
                <div className="mt-2 flex items-baseline gap-2">
                  <span className="text-2xl font-semibold tracking-tight text-zinc-950 tabular-nums">
                    {formatCurrency(kpis.revenueAtRisk)}
                  </span>
                  <span className="text-xs text-zinc-500">/ mo</span>
                </div>
              </div>

              <div className="rounded-lg border border-zinc-200 bg-white p-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-zinc-500">
                    Campaigns Approved
                  </span>
                  <FileCheck className="h-4 w-4 text-emerald-600" />
                </div>
                <div className="mt-2 flex items-baseline gap-2">
                  <span className="text-2xl font-semibold tracking-tight text-zinc-950 tabular-nums">
                    {kpis.approvedCount}
                  </span>
                  <span className="text-xs text-zinc-500 tabular-nums">
                    of {kpis.totalQueue} queued
                  </span>
                </div>
              </div>
            </section>

            {/* 3. Main Workspace (12-Column Split) */}
            <section className="grid grid-cols-1 gap-5 lg:grid-cols-12">
              {/* Left Panel — Prioritized Risk Queue (5 cols) */}
              <div className="flex flex-col overflow-hidden rounded-lg border border-zinc-200 bg-white lg:col-span-5">
                <div className="flex items-center justify-between border-b border-zinc-200 px-4 py-3">
                  <div>
                    <h2 className="text-sm font-semibold text-zinc-950">
                      Prioritized Risk Queue
                    </h2>
                    <p className="text-xs text-zinc-500">
                      Sorted by LightGBM churn probability (descending)
                    </p>
                  </div>
                  <span className="rounded-md border border-zinc-200 bg-zinc-50 px-2 py-0.5 text-[11px] font-medium text-zinc-600 tabular-nums">
                    {customers.length} total
                  </span>
                </div>

                {customers.length === 0 ? (
                  <div className="flex flex-1 flex-col items-center justify-center px-6 py-16 text-center">
                    <Users className="h-8 w-8 text-zinc-300" />
                    <p className="mt-3 text-sm font-medium text-zinc-950">
                      No high-risk customers found
                    </p>
                    <p className="mt-1 text-xs text-zinc-500">
                      Run the ML scoring pipeline to populate the retention queue.
                    </p>
                  </div>
                ) : (
                  <div className="max-h-[680px] divide-y divide-zinc-200 overflow-y-auto">
                    {customers.map((customer) => {
                      const isSelected = customer.id === selectedId;
                      return (
                        <button
                          key={customer.id}
                          type="button"
                          onClick={() => setSelectedId(customer.id)}
                          className={`w-full px-4 py-3 text-left transition-colors hover:bg-zinc-50 ${
                            isSelected
                              ? 'border-l-2 border-l-zinc-950 bg-zinc-50'
                              : 'border-l-2 border-l-transparent bg-white'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <span className="font-mono text-xs font-semibold text-zinc-950">
                                {customer.id}
                              </span>
                              <span className="rounded border border-rose-200 bg-rose-50 px-1.5 py-0.5 text-[11px] font-semibold text-rose-600 tabular-nums">
                                {formatProbability(Number(customer.churn_probability))}
                              </span>
                            </div>
                            <CampaignStatusBadge status={customer.campaign_status} />
                          </div>

                          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-zinc-500">
                            <span className="inline-flex items-center gap-1 tabular-nums">
                              <Clock className="h-3 w-3 text-zinc-400" />
                              {customer.tenure_months} mo
                            </span>
                            <span className="text-zinc-300">·</span>
                            <span>{customer.contract}</span>
                            <span className="text-zinc-300">·</span>
                            <span className="font-medium text-zinc-700 tabular-nums">
                              {formatCurrency(Number(customer.monthly_charges))}/mo
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Right Panel — XAI Explainability & Multi-Agent Retention Workbench (7 cols) */}
              <div className="flex flex-col gap-5 lg:col-span-7">
                {!selectedCustomer ? (
                  <div className="flex h-full min-h-[400px] items-center justify-center rounded-lg border border-zinc-200 bg-white p-8 text-center">
                    <div>
                      <SlidersHorizontal className="mx-auto h-8 w-8 text-zinc-300" />
                      <p className="mt-3 text-sm font-medium text-zinc-950">
                        Select a customer from the queue
                      </p>
                      <p className="mt-1 text-xs text-zinc-500">
                        Inspect SHAP churn drivers and orchestrate retention campaigns.
                      </p>
                    </div>
                  </div>
                ) : (
                  <>
                    {/* Section A — Profile & SHAP Root-Cause Analysis */}
                    <div className="rounded-lg border border-zinc-200 bg-white">
                      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-200 px-5 py-3.5">
                        <div className="flex items-center gap-2.5">
                          <span className="font-mono text-sm font-semibold text-zinc-950">
                            {selectedCustomer.id}
                          </span>
                          <span className="rounded border border-rose-200 bg-rose-50 px-2 py-0.5 text-xs font-semibold text-rose-600 tabular-nums">
                            {formatProbability(Number(selectedCustomer.churn_probability))}{' '}
                            Churn Risk
                          </span>
                        </div>
                        <CampaignStatusBadge status={selectedCustomer.campaign_status} />
                      </div>

                      {/* Customer Profile Grid */}
                      <div className="grid grid-cols-2 gap-4 border-b border-zinc-200 bg-zinc-50/60 px-5 py-3.5 sm:grid-cols-5">
                        <div>
                          <div className="text-[11px] font-medium text-zinc-500">
                            Contract
                          </div>
                          <div className="mt-0.5 text-xs font-semibold text-zinc-950">
                            {selectedCustomer.contract}
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px] font-medium text-zinc-500">
                            Tenure
                          </div>
                          <div className="mt-0.5 text-xs font-semibold text-zinc-950 tabular-nums">
                            {selectedCustomer.tenure_months} months
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px] font-medium text-zinc-500">
                            Monthly Charges
                          </div>
                          <div className="mt-0.5 text-xs font-semibold text-zinc-950 tabular-nums">
                            {formatCurrency(Number(selectedCustomer.monthly_charges))}
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px] font-medium text-zinc-500">
                            Internet Service
                          </div>
                          <div className="mt-0.5 text-xs font-semibold text-zinc-950">
                            {selectedCustomer.internet_service}
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px] font-medium text-zinc-500">
                            Tech Support
                          </div>
                          <div className="mt-0.5 text-xs font-semibold text-zinc-950">
                            {selectedCustomer.tech_support}
                          </div>
                        </div>
                      </div>

                      {/* SHAP Feature Impact Bars */}
                      <div className="px-5 py-4">
                        <div className="mb-3 flex items-center justify-between">
                          <h3 className="text-xs font-semibold tracking-wide text-zinc-950 uppercase">
                            SHAP Root-Cause Drivers
                          </h3>
                          <span className="text-[11px] text-zinc-500">
                            Log-odds contribution to churn
                          </span>
                        </div>

                        {shapDrivers.length === 0 ? (
                          <p className="text-xs text-zinc-500">
                            No SHAP driver metadata available for this customer.
                          </p>
                        ) : (
                          <div className="space-y-2.5">
                            {shapDrivers.map((driver, idx) => {
                              const impact = Number(driver.shap_impact) || 0;
                              const widthPct = Math.max(
                                8,
                                Math.min(100, (Math.abs(impact) / maxShapImpact) * 100)
                              );
                              return (
                                <div key={`${driver.feature}-${idx}`} className="space-y-1">
                                  <div className="flex items-center justify-between text-xs">
                                    <span className="font-medium text-zinc-700">
                                      {driver.feature}{' '}
                                      <span className="font-normal text-zinc-500">
                                        = {String(driver.value)}
                                      </span>
                                    </span>
                                    <span className="font-mono text-xs font-semibold text-rose-600 tabular-nums">
                                      {impact >= 0 ? `+${impact.toFixed(3)}` : impact.toFixed(3)}
                                    </span>
                                  </div>
                                  <div className="h-2 w-full overflow-hidden rounded-sm bg-zinc-100">
                                    <div
                                      className="h-full rounded-sm bg-rose-500 transition-all duration-300"
                                      style={{ width: `${widthPct}%` }}
                                    />
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Section B — Multi-Agent Campaign Orchestrator */}
                    <div className="rounded-lg border border-zinc-200 bg-white">
                      <div className="flex items-center justify-between border-b border-zinc-200 px-5 py-3.5">
                        <div className="flex items-center gap-2">
                          <Cpu className="h-4 w-4 text-zinc-700" />
                          <h3 className="text-sm font-semibold text-zinc-950">
                            Multi-Agent Retention Workbench
                          </h3>
                        </div>
                        <span className="text-[11px] text-zinc-500">
                          Strategist + Compliance Auditor
                        </span>
                      </div>

                      <div className="p-5">
                        {isGeneratingSelected ? (
                          /* Step-by-step progress state */
                          <div className="rounded-lg border border-zinc-200 bg-zinc-50 p-5">
                            <div className="flex items-center gap-2.5 text-sm font-medium text-zinc-950">
                              <Loader2 className="h-4 w-4 animate-spin text-zinc-950" />
                              <span>Orchestrating Retention Campaign...</span>
                            </div>
                            <div className="mt-4 space-y-3">
                              <div className="flex items-center gap-3 text-xs">
                                <span
                                  className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-[11px] font-semibold tabular-nums ${
                                    agentStep > 1
                                      ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                                      : 'border-zinc-950 bg-zinc-950 text-white'
                                  }`}
                                >
                                  1
                                </span>
                                <span
                                  className={
                                    agentStep >= 1
                                      ? 'font-medium text-zinc-950'
                                      : 'text-zinc-400'
                                  }
                                >
                                  Strategist Agent menyusun penawaran berdasarkan faktor SHAP...
                                </span>
                              </div>

                              <div className="flex items-center gap-3 text-xs">
                                <span
                                  className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-[11px] font-semibold tabular-nums ${
                                    agentStep > 2
                                      ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                                      : agentStep === 2
                                        ? 'border-zinc-950 bg-zinc-950 text-white'
                                        : 'border-zinc-200 bg-white text-zinc-400'
                                  }`}
                                >
                                  2
                                </span>
                                <span
                                  className={
                                    agentStep >= 2
                                      ? 'font-medium text-zinc-950'
                                      : 'text-zinc-400'
                                  }
                                >
                                  Compliance Auditor memverifikasi batas margin &amp; kebijakan...
                                </span>
                              </div>

                              <div className="flex items-center gap-3 text-xs">
                                <span
                                  className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-[11px] font-semibold tabular-nums ${
                                    agentStep === 3
                                      ? 'border-zinc-950 bg-zinc-950 text-white'
                                      : 'border-zinc-200 bg-white text-zinc-400'
                                  }`}
                                >
                                  3
                                </span>
                                <span
                                  className={
                                    agentStep >= 3
                                      ? 'font-medium text-zinc-950'
                                      : 'text-zinc-400'
                                  }
                                >
                                  Menyimpan draf teraudit ke Neon DB...
                                </span>
                              </div>
                            </div>
                          </div>
                        ) : !selectedCustomer.campaign_status ? (
                          /* Empty state */
                          <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-zinc-200 bg-zinc-50/50 px-6 py-10 text-center">
                            <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-zinc-200 bg-white">
                              <Mail className="h-5 w-5 text-zinc-600" />
                            </div>
                            <h4 className="mt-3 text-sm font-semibold text-zinc-950">
                              No Retention Campaign Draft
                            </h4>
                            <p className="mt-1 max-w-md text-xs leading-relaxed text-zinc-500">
                              Launch the Strategist &amp; Compliance Auditor pipeline to
                              generate a policy-verified retention offer tailored to this
                              customer&apos;s SHAP drivers.
                            </p>
                            <button
                              type="button"
                              onClick={() => handleRunAgent(selectedCustomer.id)}
                              className="mt-5 inline-flex h-9 items-center gap-2 rounded-md bg-zinc-900 px-4 text-xs font-medium text-white transition-colors hover:bg-zinc-800"
                            >
                              <Send className="h-3.5 w-3.5" />
                              <span>Run Retention Multi-Agent</span>
                            </button>
                          </div>
                        ) : (
                          /* Draft Available State */
                          <div className="space-y-4">
                            {/* Compliance Audit Banner */}
                            <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 px-4 py-3">
                              <div className="flex flex-wrap items-start justify-between gap-3">
                                <div className="flex items-start gap-2.5">
                                  <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                                  <div>
                                    <div className="text-xs font-semibold text-emerald-900">
                                      Compliance &amp; Margin Audit
                                    </div>
                                    <p className="mt-0.5 text-xs text-emerald-800">
                                      {selectedCustomer.compliance_notes ||
                                        'Passed all company retention policy checks.'}
                                    </p>
                                  </div>
                                </div>
                                <span className="rounded-md border border-emerald-200 bg-white px-2 py-0.5 text-[11px] font-medium text-emerald-700 tabular-nums">
                                  Passed in {selectedCustomer.revision_count ?? 1}{' '}
                                  {(selectedCustomer.revision_count ?? 1) === 1
                                    ? 'iteration'
                                    : 'iterations'}
                                </span>
                              </div>

                              {selectedCustomer.audit_checklist &&
                                selectedCustomer.audit_checklist.length > 0 && (
                                  <div className="mt-3 grid grid-cols-1 gap-1.5 border-t border-emerald-200/80 pt-3 sm:grid-cols-2">
                                    {selectedCustomer.audit_checklist.map((item, idx) => (
                                      <div
                                        key={`${item.rule}-${idx}`}
                                        className="flex items-start gap-2 rounded-md border border-emerald-200/70 bg-white/80 px-2.5 py-2 text-[11px]"
                                      >
                                        {item.passed ? (
                                          <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
                                        ) : (
                                          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-600" />
                                        )}
                                        <div>
                                          <div className="font-semibold text-zinc-950">
                                            {item.rule}
                                          </div>
                                          <div className="mt-0.5 text-zinc-600">
                                            {item.detail}
                                          </div>
                                        </div>
                                      </div>
                                    ))}
                                  </div>
                                )}
                            </div>

                            {/* Email Preview Card */}
                            <div className="overflow-hidden rounded-lg border border-zinc-200 bg-white">
                              <div className="border-b border-zinc-200 bg-zinc-50 px-4 py-3">
                                <div className="text-[11px] font-medium tracking-wide text-zinc-500 uppercase">
                                  Offer Summary
                                </div>
                                <div className="mt-1 text-xs font-semibold text-zinc-950">
                                  {selectedCustomer.offer_summary}
                                </div>
                              </div>

                              <div className="border-b border-zinc-200 px-4 py-2.5">
                                <div className="flex items-baseline gap-2 text-xs">
                                  <span className="font-medium text-zinc-500">
                                    Subject:
                                  </span>
                                  <span className="font-semibold text-zinc-950">
                                    {selectedCustomer.email_subject}
                                  </span>
                                </div>
                              </div>

                              <div className="px-4 py-4">
                                <pre className="whitespace-pre-wrap font-sans text-xs leading-relaxed text-zinc-700">
                                  {selectedCustomer.email_body}
                                </pre>
                              </div>
                            </div>

                            {/* Human-in-the-Loop Action Bar */}
                            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                              <button
                                type="button"
                                onClick={() => handleRunAgent(selectedCustomer.id)}
                                disabled={isApprovingSelected}
                                className="inline-flex h-9 items-center gap-1.5 rounded-md border border-zinc-200 bg-white px-3.5 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-50 hover:text-zinc-950 disabled:cursor-not-allowed disabled:opacity-50"
                              >
                                <RotateCcw className="h-3.5 w-3.5" />
                                <span>Regenerate Draft</span>
                              </button>

                              {selectedCustomer.campaign_status === 'APPROVED' ? (
                                <div className="inline-flex h-9 items-center gap-1.5 rounded-md border border-emerald-200 bg-emerald-50 px-4 text-xs font-medium text-emerald-700">
                                  <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                                  <span>Approved &amp; Queued</span>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleApproveCampaign(selectedCustomer.id)
                                  }
                                  disabled={isApprovingSelected}
                                  className="inline-flex h-9 items-center gap-1.5 rounded-md bg-zinc-900 px-4 text-xs font-medium text-white transition-colors hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-50"
                                >
                                  {isApprovingSelected ? (
                                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                  ) : (
                                    <CheckCircle2 className="h-3.5 w-3.5" />
                                  )}
                                  <span>Approve &amp; Queue Campaign</span>
                                </button>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  </>
                )}
              </div>
            </section>
          </div>
        )}
      </main>
    </div>
  );
}
