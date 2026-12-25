import 'dotenv/config';
import express from 'express';
import http from 'http';
import path from 'path';
import { WebSocketServer, type WebSocket } from 'ws';
import {
  adjustInventoryStock,
  createAutomatedInvoice,
  createInventoryItem,
  getDashboardSnapshot,
  getOrCreateUser,
  recordAuditLog,
  recordPackingSlipDispatches,
  recordWalletOrPayoutTransaction,
  resetDepartmentBudgets,
  toggleServiceStatus,
  updateInvoiceStatus,
  updatePricingPlanPermissions,
  updateUserRoleAndPlan,
  upsertDepartmentBudget,
} from './src/db/queries.ts';
import {
  connectLiveVoiceSession,
  formatGeminiError,
  generateMusicTrack,
  generateOrEditImage,
  generateVideoWithOmni,
  mapsWithGrounding,
  searchWithGrounding,
  transcribeAudioClip,
} from './src/lib/gemini.ts';
import { requireAuth, type AuthRequest } from './src/middleware/auth.ts';

async function startServer() {
  const app = express();
  const PORT = 3000;

  app.use(express.json({ limit: '25mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', service: 'janbazar-erp-api' });
  });

  app.get('/api/dashboard', async (_req, res) => {
    try {
      const snapshot = await getDashboardSnapshot();
      res.json(snapshot);
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to load dashboard';
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/auth/sync', requireAuth, async (req: AuthRequest, res) => {
    try {
      const uid = req.user?.uid;
      const email = req.user?.email || 'partner@janbazar.in';
      const name = typeof req.user?.name === 'string' ? req.user.name : undefined;
      if (!uid) {
        return res.status(401).json({ error: 'Unauthorized: Missing UID' });
      }
      const userProfile = await getOrCreateUser(uid, email, name);
      res.json({ user: userProfile });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to sync user';
      res.status(500).json({ error: msg });
    }
  });

  app.patch('/api/users/:id/role', requireAuth, async (req: AuthRequest, res) => {
    try {
      const id = Number(req.params.id);
      const { role, tierLevel, pricingPlanId, region } = req.body ?? {};
      if (!Number.isInteger(id) || !role || !Number.isInteger(Number(tierLevel))) {
        return res.status(400).json({ error: 'Invalid role assignment payload' });
      }
      const updated = await updateUserRoleAndPlan(
        id,
        String(role),
        Number(tierLevel),
        pricingPlanId ? Number(pricingPlanId) : null,
        String(region || 'National Zone'),
      );
      await recordAuditLog({
        actorEmail: req.user?.email || 'authenticated-admin',
        actorUid: req.user?.uid,
        actionType: 'Role Assignment',
        entityType: 'RBAC',
        entityRef: updated.fullName,
        summary: `Assigned ${updated.role} (Tier ${updated.tierLevel}) in ${updated.region}.`,
        metadata: { userId: id, role: updated.role, tierLevel: updated.tierLevel },
      });
      res.json({ user: updated });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to update role';
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/inventory', requireAuth, async (req: AuthRequest, res) => {
    try {
      const {
        sku,
        name,
        category,
        warehouse,
        fulfillmentChannel,
        stockQty,
        reorderThreshold,
        unitPriceInr,
        tierPriceInr,
      } = req.body ?? {};

      if (!sku || !name || !category || !warehouse || !fulfillmentChannel) {
        return res.status(400).json({ error: 'Missing required SKU fields' });
      }

      const item = await createInventoryItem({
        sku: String(sku).trim().toUpperCase(),
        name: String(name).trim(),
        category: String(category).trim(),
        warehouse: String(warehouse).trim(),
        fulfillmentChannel: String(fulfillmentChannel).trim(),
        stockQty: Math.max(0, Number(stockQty) || 0),
        reorderThreshold: Math.max(1, Number(reorderThreshold) || 20),
        unitPriceInr: Math.max(1, Number(unitPriceInr) || 1000),
        tierPriceInr: Math.max(1, Number(tierPriceInr) || 850),
      });
      await recordAuditLog({
        actorEmail: req.user?.email || 'authenticated-admin',
        actorUid: req.user?.uid,
        actionType: 'SKU Created',
        entityType: 'Inventory',
        entityRef: item.sku,
        summary: `Registered ${item.name} (${item.stockQty} units) at ${item.warehouse}.`,
        metadata: { sku: item.sku, stockQty: item.stockQty, warehouse: item.warehouse },
      });
      res.status(201).json({ item });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to create inventory item';
      res.status(500).json({ error: msg });
    }
  });

  app.patch('/api/inventory/:id/stock', requireAuth, async (req: AuthRequest, res) => {
    try {
      const id = Number(req.params.id);
      const delta = Number(req.body?.delta);
      if (!Number.isInteger(id) || Number.isNaN(delta)) {
        return res.status(400).json({ error: 'Invalid stock adjustment payload' });
      }
      const item = await adjustInventoryStock(id, delta);
      await recordAuditLog({
        actorEmail: req.user?.email || 'authenticated-admin',
        actorUid: req.user?.uid,
        actionType: 'Stock Update',
        entityType: 'Inventory',
        entityRef: item.sku,
        summary: `Adjusted ${item.name} by ${delta >= 0 ? `+${delta}` : delta} units (now ${item.stockQty} units).`,
        metadata: { sku: item.sku, delta, newStockQty: item.stockQty },
      });
      res.json({ item });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to adjust stock';
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/invoices', requireAuth, async (req: AuthRequest, res) => {
    try {
      const {
        userId,
        customerName,
        dealerTier,
        serviceType,
        fulfillmentChannel,
        subtotalInr,
        commissionPct,
        status,
      } = req.body ?? {};

      if (!customerName || !dealerTier || !serviceType || !fulfillmentChannel || !subtotalInr) {
        return res.status(400).json({ error: 'Missing required invoice fields' });
      }

      const invoice = await createAutomatedInvoice({
        userId: userId ? Number(userId) : null,
        customerName: String(customerName).trim(),
        dealerTier: String(dealerTier),
        serviceType: String(serviceType),
        fulfillmentChannel: String(fulfillmentChannel),
        subtotalInr: Math.max(100, Number(subtotalInr)),
        commissionPct: Math.max(0, Math.min(40, Number(commissionPct) || 10)),
        status: String(status || 'Paid'),
      });
      await recordAuditLog({
        actorEmail: req.user?.email || 'authenticated-admin',
        actorUid: req.user?.uid,
        actionType: 'Invoice Generated',
        entityType: 'Billing',
        entityRef: invoice.invoiceNumber,
        summary: `Issued ${invoice.serviceType} invoice for ${invoice.customerName} (INR ${invoice.totalAmountInr.toLocaleString('en-IN')}).`,
        metadata: { invoiceNumber: invoice.invoiceNumber, totalAmountInr: invoice.totalAmountInr, status: invoice.status },
      });
      res.status(201).json({ invoice });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to generate invoice';
      res.status(500).json({ error: msg });
    }
  });

  app.patch('/api/invoices/:id/status', requireAuth, async (req: AuthRequest, res) => {
    try {
      const id = Number(req.params.id);
      const status = String(req.body?.status || '');
      if (!Number.isInteger(id) || !['Paid', 'Pending', 'Overdue'].includes(status)) {
        return res.status(400).json({ error: 'Invalid invoice status' });
      }
      const invoice = await updateInvoiceStatus(id, status);
      await recordAuditLog({
        actorEmail: req.user?.email || 'authenticated-admin',
        actorUid: req.user?.uid,
        actionType: 'Invoice Status',
        entityType: 'Billing',
        entityRef: invoice.invoiceNumber,
        summary: `Updated invoice ${invoice.invoiceNumber} status to ${invoice.status}.`,
        metadata: { invoiceId: id, status: invoice.status },
      });
      res.json({ invoice });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to update invoice';
      res.status(500).json({ error: msg });
    }
  });

  app.patch('/api/services/:id/toggle', requireAuth, async (req: AuthRequest, res) => {
    try {
      const id = Number(req.params.id);
      const isEnabled = Boolean(req.body?.isEnabled);
      if (!Number.isInteger(id)) {
        return res.status(400).json({ error: 'Invalid service ID' });
      }
      const service = await toggleServiceStatus(id, isEnabled);
      await recordAuditLog({
        actorEmail: req.user?.email || 'authenticated-admin',
        actorUid: req.user?.uid,
        actionType: 'Service Toggled',
        entityType: 'Service',
        entityRef: service.name,
        summary: `${service.isEnabled ? 'Enabled' : 'Paused'} ${service.name} vertical.`,
        metadata: { serviceId: id, isEnabled: service.isEnabled },
      });
      res.json({ service });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to toggle service';
      res.status(500).json({ error: msg });
    }
  });

  app.patch('/api/plans/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const id = Number(req.params.id);
      const { permissionsJson, commissionRatePct } = req.body ?? {};
      if (!Number.isInteger(id) || typeof permissionsJson !== 'string') {
        return res.status(400).json({ error: 'Invalid plan update payload' });
      }
      const plan = await updatePricingPlanPermissions(
        id,
        permissionsJson,
        Math.max(0, Math.min(50, Number(commissionRatePct) || 10)),
      );
      await recordAuditLog({
        actorEmail: req.user?.email || 'authenticated-admin',
        actorUid: req.user?.uid,
        actionType: 'Plan Permissions',
        entityType: 'Pricing Plan',
        entityRef: plan.name,
        summary: `Updated administrative permissions for ${plan.name} (${plan.commissionRatePct}% commission).`,
        metadata: { planId: id, commissionRatePct: plan.commissionRatePct },
      });
      res.json({ plan });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to update plan';
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/wallet/payout', requireAuth, async (req: AuthRequest, res) => {
    try {
      const { userId, recipientName, roleTier, region, txType, amountInr, status } =
        req.body ?? {};
      if (!recipientName || !roleTier || !txType || !amountInr) {
        return res.status(400).json({ error: 'Missing required payout fields' });
      }
      const tx = await recordWalletOrPayoutTransaction({
        userId: userId ? Number(userId) : null,
        recipientName: String(recipientName).trim(),
        roleTier: String(roleTier),
        region: String(region || 'National Hub'),
        txType: String(txType),
        amountInr: Math.max(100, Number(amountInr)),
        status: String(status || 'Settled'),
      });
      await recordAuditLog({
        actorEmail: req.user?.email || 'authenticated-admin',
        actorUid: req.user?.uid,
        actionType: 'Wallet Settlement',
        entityType: 'Wallet',
        entityRef: tx.referenceCode,
        summary: `Processed ${tx.txType} of INR ${tx.amountInr.toLocaleString('en-IN')} to ${tx.recipientName}.`,
        metadata: { referenceCode: tx.referenceCode, amountInr: tx.amountInr, txType: tx.txType },
      });
      res.status(201).json({ transaction: tx });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to record transaction';
      res.status(500).json({ error: msg });
    }
  });

  app.put('/api/budgets/:slug', requireAuth, async (req: AuthRequest, res) => {
    try {
      const slug = String(req.params.slug || '')
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9_]+/g, '_')
        .slice(0, 100);
      const { department, thresholdInr } = req.body ?? {};
      const numericThreshold = Number(thresholdInr);
      if (
        !slug ||
        !department ||
        typeof department !== 'string' ||
        !Number.isFinite(numericThreshold)
      ) {
        return res.status(400).json({ error: 'Invalid department budget payload' });
      }
      const clamped = Math.max(1000, Math.min(100000000, Math.round(numericThreshold)));
      const actorEmail = req.user?.email || 'authenticated-admin';
      const budget = await upsertDepartmentBudget({
        slug,
        department: department.trim().slice(0, 120),
        thresholdInr: clamped,
        updatedBy: actorEmail,
      });
      await recordAuditLog({
        actorEmail,
        actorUid: req.user?.uid,
        actionType: 'Budget Threshold',
        entityType: 'Budget Governance',
        entityRef: budget.department,
        summary: `Set ${budget.department} overrun alert threshold to INR ${budget.thresholdInr.toLocaleString('en-IN')}.`,
        metadata: { slug: budget.slug, thresholdInr: budget.thresholdInr },
      });
      res.json({ budget });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to update department budget';
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/budgets/reset', requireAuth, async (req: AuthRequest, res) => {
    try {
      const rawItems = Array.isArray(req.body?.items) ? req.body.items : [];
      if (rawItems.length === 0) {
        return res.status(400).json({ error: 'Budget defaults list is required' });
      }
      const sanitized = rawItems
        .filter(
          (item: unknown): item is { slug: string; department: string; thresholdInr: number } =>
            Boolean(item && typeof item === 'object'),
        )
        .map((item: { slug: string; department: string; thresholdInr: number }) => ({
          slug: String(item.slug || '')
            .trim()
            .toLowerCase()
            .replace(/[^a-z0-9_]+/g, '_')
            .slice(0, 100),
          department: String(item.department || '').trim().slice(0, 120),
          thresholdInr: Math.max(
            1000,
            Math.min(100000000, Math.round(Number(item.thresholdInr) || 300000)),
          ),
        }))
        .filter((item: { slug: string; department: string }) => Boolean(item.slug && item.department));

      const actorEmail = req.user?.email || 'authenticated-admin';
      const budgets = await resetDepartmentBudgets(sanitized, actorEmail);
      await recordAuditLog({
        actorEmail,
        actorUid: req.user?.uid,
        actionType: 'Budget Reset',
        entityType: 'Budget Governance',
        entityRef: `${budgets.length} Departments`,
        summary: `Reset ${budgets.length} department overrun thresholds to baseline ERP limits.`,
        metadata: { count: budgets.length },
      });
      res.json({ budgets });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to reset department budgets';
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/packing-slips', requireAuth, async (req: AuthRequest, res) => {
    try {
      const { slips, paperFormat, blindSlip } = req.body ?? {};
      if (!Array.isArray(slips) || slips.length === 0) {
        return res.status(400).json({ error: 'At least one invoice slip entry is required.' });
      }
      const actorEmail = req.user?.email || 'authenticated-admin';
      const format: '4x6' | '80mm' = paperFormat === '80mm' ? '80mm' : '4x6';
      const isBlind = blindSlip !== false;

      const sanitized = slips
        .slice(0, 50)
        .filter((s: unknown) => Boolean(s && typeof s === 'object'))
        .map(
          (s: {
            invoiceId?: unknown;
            invoiceNumber?: unknown;
            customerName?: unknown;
            totalUnits?: unknown;
          }) => ({
            invoiceId: Number(s.invoiceId),
            invoiceNumber: String(s.invoiceNumber || '').trim().slice(0, 64),
            customerName: String(s.customerName || '').trim().slice(0, 140),
            paperFormat: format,
            blindSlip: isBlind,
            totalUnits: Math.max(1, Math.min(10000, Math.round(Number(s.totalUnits) || 1))),
            printedByEmail: actorEmail,
          }),
        )
        .filter((s) => Number.isInteger(s.invoiceId) && s.invoiceId > 0 && Boolean(s.invoiceNumber));

      if (sanitized.length === 0) {
        return res.status(400).json({ error: 'No valid invoice slip entries provided.' });
      }

      const dispatches = await recordPackingSlipDispatches(sanitized);
      await recordAuditLog({
        actorEmail,
        actorUid: req.user?.uid,
        actionType: 'Packing Slip Dispatched',
        entityType: 'Warehouse Dispatch',
        entityRef:
          dispatches.length === 1
            ? dispatches[0].invoiceNumber
            : `${dispatches.length} Thermal Slips`,
        summary: `Generated ${dispatches.length} ${format} thermal packing slip(s) (${isBlind ? 'blind' : 'declared value'}).`,
        metadata: {
          paperFormat: format,
          blindSlip: isBlind,
          invoices: dispatches.map((d) => d.invoiceNumber),
        },
      });

      res.status(201).json({ dispatches });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to log packing slip dispatch';
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/ai/image', async (req, res) => {
    try {
      const {
        prompt,
        aspectRatio,
        imageSize,
        imageBase64,
        imageMimeType,
        useGoogleSearch,
      } = req.body ?? {};
      if (!prompt || typeof prompt !== 'string') {
        return res.status(400).json({ error: 'Prompt is required for image generation.' });
      }
      const result = await generateOrEditImage({
        prompt: prompt.trim(),
        aspectRatio: typeof aspectRatio === 'string' ? aspectRatio : '1:1',
        imageSize: typeof imageSize === 'string' ? imageSize : '1K',
        imageBase64: typeof imageBase64 === 'string' ? imageBase64 : undefined,
        imageMimeType: typeof imageMimeType === 'string' ? imageMimeType : undefined,
        useGoogleSearch: Boolean(useGoogleSearch),
      });
      res.json(result);
    } catch (error: unknown) {
      const { status, message } = formatGeminiError(error);
      res.status(status).json({ error: message });
    }
  });

  app.post('/api/ai/search', async (req, res) => {
    try {
      const { query } = req.body ?? {};
      if (!query || typeof query !== 'string') {
        return res.status(400).json({ error: 'Search query is required.' });
      }
      const result = await searchWithGrounding(query.trim());
      res.json(result);
    } catch (error: unknown) {
      const { status, message } = formatGeminiError(error);
      res.status(status).json({ error: message });
    }
  });

  app.post('/api/ai/maps', async (req, res) => {
    try {
      const { query, latitude, longitude } = req.body ?? {};
      if (!query || typeof query !== 'string') {
        return res.status(400).json({ error: 'Location query is required.' });
      }
      const result = await mapsWithGrounding({
        query: query.trim(),
        latitude: typeof latitude === 'number' ? latitude : undefined,
        longitude: typeof longitude === 'number' ? longitude : undefined,
      });
      res.json(result);
    } catch (error: unknown) {
      const { status, message } = formatGeminiError(error);
      res.status(status).json({ error: message });
    }
  });

  app.post('/api/ai/transcribe', async (req, res) => {
    try {
      const { audioBase64, mimeType, prompt } = req.body ?? {};
      if (!audioBase64 || typeof audioBase64 !== 'string') {
        return res.status(400).json({ error: 'Audio payload is required.' });
      }
      const result = await transcribeAudioClip({
        audioBase64,
        mimeType: typeof mimeType === 'string' ? mimeType : 'audio/webm',
        prompt: typeof prompt === 'string' ? prompt : undefined,
      });
      res.json(result);
    } catch (error: unknown) {
      const { status, message } = formatGeminiError(error);
      res.status(status).json({ error: message });
    }
  });

  app.post('/api/ai/video', async (req, res) => {
    try {
      const { prompt, aspectRatio, duration, imageBase64, imageMimeType } = req.body ?? {};
      if (!prompt || typeof prompt !== 'string') {
        return res.status(400).json({ error: 'Motion or scene prompt is required.' });
      }
      const result = await generateVideoWithOmni({
        prompt: prompt.trim(),
        aspectRatio: aspectRatio === '9:16' ? '9:16' : '16:9',
        duration: typeof duration === 'string' ? duration : '8s',
        imageBase64: typeof imageBase64 === 'string' ? imageBase64 : undefined,
        imageMimeType: typeof imageMimeType === 'string' ? imageMimeType : undefined,
      });
      res.json(result);
    } catch (error: unknown) {
      const { status, message } = formatGeminiError(error);
      res.status(status).json({ error: message });
    }
  });

  app.post('/api/ai/music', async (req, res) => {
    try {
      const { prompt, model, imageBase64, imageMimeType } = req.body ?? {};
      if (!prompt || typeof prompt !== 'string' || !prompt.trim()) {
        return res.status(400).json({ error: 'Music prompt is required.' });
      }
      const selectedModel =
        model === 'lyria-3-pro-preview' ? 'lyria-3-pro-preview' : 'lyria-3-clip-preview';
      const result = await generateMusicTrack({
        prompt: prompt.trim(),
        model: selectedModel,
        imageBase64: typeof imageBase64 === 'string' ? imageBase64 : undefined,
        imageMimeType: typeof imageMimeType === 'string' ? imageMimeType : undefined,
      });
      res.json(result);
    } catch (error: unknown) {
      const { status, message } = formatGeminiError(error);
      res.status(status).json({ error: message });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (request, socket, head) => {
    const pathname = new URL(request.url || '/', 'http://localhost').pathname;
    if (pathname === '/api/ai/live') {
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request);
      });
    } else {
      socket.destroy();
    }
  });

  wss.on('connection', async (clientWs: WebSocket, req) => {
    const voiceParam =
      new URL(req.url || '/', 'http://localhost').searchParams.get('voice') || 'Zephyr';

    let session: Awaited<ReturnType<typeof connectLiveVoiceSession>> | null = null;
    try {
      session = await connectLiveVoiceSession({
        voiceName: voiceParam,
        onAudio: (audio) => {
          if (clientWs.readyState === clientWs.OPEN) {
            clientWs.send(JSON.stringify({ audio }));
          }
        },
        onInputTranscript: (inputTranscript) => {
          if (clientWs.readyState === clientWs.OPEN) {
            clientWs.send(JSON.stringify({ inputTranscript }));
          }
        },
        onOutputTranscript: (outputTranscript) => {
          if (clientWs.readyState === clientWs.OPEN) {
            clientWs.send(JSON.stringify({ outputTranscript }));
          }
        },
        onInterrupted: () => {
          if (clientWs.readyState === clientWs.OPEN) {
            clientWs.send(JSON.stringify({ interrupted: true }));
          }
        },
        onTurnComplete: () => {
          if (clientWs.readyState === clientWs.OPEN) {
            clientWs.send(JSON.stringify({ turnComplete: true }));
          }
        },
        onError: (err) => {
          if (clientWs.readyState === clientWs.OPEN) {
            clientWs.send(JSON.stringify({ error: err.message }));
          }
        },
        onClose: () => {
          if (clientWs.readyState === clientWs.OPEN) {
            clientWs.close();
          }
        },
      });

      if (clientWs.readyState === clientWs.OPEN) {
        clientWs.send(JSON.stringify({ status: 'connected', model: 'gemini-3.8-live' }));
      }
    } catch (error: unknown) {
      const { message } = formatGeminiError(error);
      if (clientWs.readyState === clientWs.OPEN) {
        clientWs.send(JSON.stringify({ error: message }));
        clientWs.close();
      }
      return;
    }

    clientWs.on('message', (raw) => {
      if (!session) return;
      try {
        const payload = JSON.parse(raw.toString()) as {
          audio?: string;
          text?: string;
        };
        if (payload.audio) {
          session.sendRealtimeInput({
            audio: { data: payload.audio, mimeType: 'audio/pcm;rate=16000' },
          });
        } else if (payload.text) {
          session.sendRealtimeInput({
            text: payload.text,
          });
        }
      } catch (err) {
        console.error('Live WebSocket message parse error:', err);
      }
    });

    clientWs.on('close', () => {
      try {
        session?.close();
      } catch {
        // Ignore already-closed session
      }
    });
  });

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`JanBazar ERP server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Server startup failed:', err);
  process.exit(1);
});
