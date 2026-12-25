import { useState } from 'react';
import { Check, Copy, Download } from 'lucide-react';
import {
  DOCKER_ECS_FARGATE,
  ECS_TASK_JSON,
  FASTAPI_BACKEND_PY,
  FLUTTER_API_CLIENT_DART,
  FLUTTER_THEME_DART,
} from '../data/deploymentBlueprints.ts';

type BlueprintTab = 'flutter' | 'fastapi' | 'aws-ecs' | 'gcp-env';

export function CloudDeployView() {
  const [activeTab, setActiveTab] = useState<BlueprintTab>('aws-ecs');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [gcpVars, setGcpVars] = useState({
    GCP_PROJECT_ID: 'janbazar-erp-development',
    FIREBASE_PROJECT_ID: 'janbazar-erp-development',
    CLOUD_SQL_CONNECTION_NAME: 'janbazar-erp-development:asia-southeast1:janbazar-pg',
    POSTGRES_DB: 'janbazar_erp',
    POSTGRES_USER: 'janbazar_app',
    JWT_ALGORITHM: 'RS256',
    OAUTH2_CLIENT_ID: 'YOUR_GOOGLE_OAUTH2_CLIENT_ID.apps.googleusercontent.com',
    AWS_ECS_CLUSTER: 'janbazar-erp-prod',
    AWS_REGION: 'ap-south-1',
    APP_ENV: 'development',
  });

  const envFileContent = Object.entries(gcpVars)
    .map(([k, v]) => `${k}="${v}"`)
    .join('\n');

  const handleCopy = async (id: string, text: string) => {
    await navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1800);
  };

  const handleDownloadEnv = () => {
    const blob = new Blob([envFileContent + '\n'], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'janbazar-erp-development.env';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between border-b border-slate-200 pb-6">
        <div>
          <p className="text-xs font-medium text-slate-500">
            Flutter iOS & Android · Python FastAPI · AWS ECS Fargate · GCP janbazar-erp-development
          </p>
          <h1 className="mt-1 text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
            Multi-Platform Codebase & Cloud Deployment Guide
          </h1>
        </div>

        <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 overflow-x-auto">
          {[
            { id: 'aws-ecs', label: 'AWS ECS Fargate' },
            { id: 'gcp-env', label: 'GCP Env Config' },
            { id: 'flutter', label: 'Flutter Mobile' },
            { id: 'fastapi', label: 'Python FastAPI' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id as BlueprintTab)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === tab.id
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {activeTab === 'aws-ecs' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
            {[
              { step: '01. Containerize', text: 'Build multi-stage FastAPI Docker image & push to Amazon ECR.' },
              { step: '02. Secrets & RDS', text: 'Store PostgreSQL URL, JWT keys & Firebase creds in AWS Secrets Manager.' },
              { step: '03. Fargate Service', text: 'Run serverless ECS Fargate tasks across 2+ AZs behind an ALB.' },
              { step: '04. Auto-Scaling', text: 'Scale Fargate tasks by CPU/ALB target tracking with CloudWatch logs.' },
            ].map((item) => (
              <div key={item.step} className="rounded-xl border border-slate-200 bg-white p-5">
                <p className="text-xs font-semibold text-[#5B14B8]">{item.step}</p>
                <p className="mt-2 text-xs leading-relaxed text-slate-600">{item.text}</p>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <CodeCard
              title="Dockerfile & AWS ECS Fargate CLI Pipeline"
              subtitle="Project: janbazar-erp-development · Region: ap-south-1"
              code={DOCKER_ECS_FARGATE}
              copied={copiedId === 'docker'}
              onCopy={() => handleCopy('docker', DOCKER_ECS_FARGATE)}
            />
            <CodeCard
              title="ECS Fargate Task Definition (ecs-task-definition.json)"
              subtitle="Serverless container orchestration with AWS Secrets Manager"
              code={ECS_TASK_JSON}
              copied={copiedId === 'ecs-json'}
              onCopy={() => handleCopy('ecs-json', ECS_TASK_JSON)}
            />
          </div>
        </div>
      )}

      {activeTab === 'gcp-env' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="lg:col-span-7 rounded-xl border border-slate-200 bg-white p-6 space-y-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                GCP Project Environment Variables (janbazar-erp-development)
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Customize values and export .env or apply via gcloud run / Cloud Build
              </p>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {Object.entries(gcpVars).map(([key, val]) => (
                <div key={key}>
                  <label className="block font-mono text-[11px] font-medium text-slate-600">
                    {key}
                  </label>
                  <input
                    type="text"
                    value={val}
                    onChange={(e) =>
                      setGcpVars((prev) => ({ ...prev, [key]: e.target.value }))
                    }
                    className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-1.5 font-mono text-xs text-slate-900 focus:border-[#5B14B8] focus:outline-none"
                  />
                </div>
              ))}
            </div>
          </div>

          <div className="lg:col-span-5 rounded-xl border border-slate-200 bg-white p-6 flex flex-col justify-between space-y-4">
            <div>
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900">
                  Generated .env & gcloud CLI
                </h3>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleCopy('env', envFileContent)}
                    className="inline-flex items-center gap-1 rounded border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:border-[#5B14B8] cursor-pointer"
                  >
                    {copiedId === 'env' ? (
                      <Check className="h-3.5 w-3.5 text-emerald-600" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    Copy
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadEnv}
                    className="inline-flex items-center gap-1 rounded bg-[#5B14B8] px-2.5 py-1 text-xs font-medium text-white hover:bg-[#4A0D9E] cursor-pointer"
                  >
                    <Download className="h-3.5 w-3.5" />
                    .env
                  </button>
                </div>
              </div>
              <pre className="mt-3 overflow-x-auto rounded-lg bg-slate-950 p-4 font-mono text-xs text-slate-100 leading-relaxed">
                {envFileContent}
              </pre>
            </div>

            <div className="border-t border-slate-100 pt-4">
              <p className="text-xs font-medium text-slate-700">
                Apply to GCP Project janbazar-erp-development:
              </p>
              <pre className="mt-2 overflow-x-auto rounded-lg bg-slate-950 p-3 font-mono text-[11px] text-slate-200">
                {`gcloud config set project ${gcpVars.GCP_PROJECT_ID}\ngcloud secrets create janbazar-erp-env --data-file=janbazar-erp-development.env`}
              </pre>
            </div>
          </div>
        </div>
      )}

      {activeTab === 'flutter' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <CodeCard
            title="Flutter Logo-Matched Brand Theme (lib/theme/janbazar_theme.dart)"
            subtitle="Royal Violet #5B14B8 & Amber Orange #FF6B00 across iOS & Android"
            code={FLUTTER_THEME_DART}
            copied={copiedId === 'flutter-theme'}
            onCopy={() => handleCopy('flutter-theme', FLUTTER_THEME_DART)}
          />
          <CodeCard
            title="Flutter Firebase Auth + Dio Client (lib/services/api_client.dart)"
            subtitle="Cross-platform build: flutter build ipa && flutter build appbundle"
            code={FLUTTER_API_CLIENT_DART}
            copied={copiedId === 'flutter-api'}
            onCopy={() => handleCopy('flutter-api', FLUTTER_API_CLIENT_DART)}
          />
        </div>
      )}

      {activeTab === 'fastapi' && (
        <CodeCard
          title="Python FastAPI + AsyncPG PostgreSQL + Firebase/OAuth2 RBAC (app/main.py)"
          subtitle="Enforces 11-role & 6-tier supply-chain permissions"
          code={FASTAPI_BACKEND_PY}
          copied={copiedId === 'fastapi'}
          onCopy={() => handleCopy('fastapi', FASTAPI_BACKEND_PY)}
        />
      )}
    </div>
  );
}

function CodeCard({
  title,
  subtitle,
  code,
  copied,
  onCopy,
}: {
  title: string;
  subtitle: string;
  code: string;
  copied: boolean;
  onCopy: () => void;
}) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
      <div className="flex items-center justify-between gap-4 border-b border-slate-100 px-5 py-4">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-slate-900 truncate">{title}</h3>
          <p className="text-xs text-slate-500 truncate">{subtitle}</p>
        </div>
        <button
          type="button"
          onClick={onCopy}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:border-[#5B14B8] hover:text-[#5B14B8] shrink-0 cursor-pointer"
        >
          {copied ? (
            <>
              <Check className="h-3.5 w-3.5 text-emerald-600" />
              Copied
            </>
          ) : (
            <>
              <Copy className="h-3.5 w-3.5" />
              Copy
            </>
          )}
        </button>
      </div>
      <pre className="overflow-x-auto bg-slate-950 p-5 font-mono text-xs text-slate-100 leading-relaxed">
        {code}
      </pre>
    </div>
  );
}
