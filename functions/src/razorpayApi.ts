// Minimal Razorpay REST client (Subscriptions, Plans, Invoices, Add-ons, Payment Links). The key secret
// stays on the server; requests use HTTP basic auth as Razorpay requires.
export class RazorpayError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export function razorpayClient(keyId: string, keySecret: string, fetcher: typeof fetch = fetch) {
  if (!keyId || !keySecret) throw new RazorpayError(412, 'Razorpay keys are not set up yet.');
  const auth = 'Basic ' + Buffer.from(`${keyId}:${keySecret}`).toString('base64');
  async function call(method: string, path: string, body?: any) {
    const response = await fetcher('https://api.razorpay.com/v1' + path, {
      method,
      headers: { Authorization: auth, 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const data: any = await response.json().catch(() => ({}));
    if (!response.ok) throw new RazorpayError(response.status, `Razorpay: ${data?.error?.description || response.statusText || 'request failed'}`);
    return data;
  }
  return {
    mode: keyId.startsWith('rzp_live_') ? 'live' : 'test',
    createPlan: (amount: number, name: string, notes: Record<string, string>) =>
      call('POST', '/plans', { period: 'monthly', interval: 1, item: { name, amount: Math.round(amount * 100), currency: 'INR' }, notes }),
    getPlan: (id: string) => call('GET', `/plans/${encodeURIComponent(id)}`),
    createSubscription: (body: any) => call('POST', '/subscriptions', body),
    getSubscription: (id: string) => call('GET', `/subscriptions/${encodeURIComponent(id)}`),
    listSubscriptions: (count = 100, skip = 0) => call('GET', `/subscriptions?count=${count}&skip=${skip}`),
    invoices: async (subscriptionId: string) => {
      const items: any[] = [];
      for (let skip = 0; skip < 1000; skip += 100) {
        const page = await call('GET', `/invoices?subscription_id=${encodeURIComponent(subscriptionId)}&count=100&skip=${skip}`);
        items.push(...(page.items || []));
        if ((page.items || []).length < 100) break;
      }
      return items;
    },
    cancel: (id: string, atCycleEnd: boolean) => call('POST', `/subscriptions/${encodeURIComponent(id)}/cancel`, { cancel_at_cycle_end: atCycleEnd ? 1 : 0 }),
    pause: (id: string) => call('POST', `/subscriptions/${encodeURIComponent(id)}/pause`, { pause_at: 'now' }),
    resume: (id: string) => call('POST', `/subscriptions/${encodeURIComponent(id)}/resume`, { resume_at: 'now' }),
    /** A one-time amount added to the subscription's next charge. */
    createAddon: (subscriptionId: string, name: string, amount: number) =>
      call('POST', `/subscriptions/${encodeURIComponent(subscriptionId)}/addons`, { item: { name, amount: Math.round(amount * 100), currency: 'INR' }, quantity: 1 }),
    deleteAddon: (id: string) => call('DELETE', `/addons/${encodeURIComponent(id)}`),
    createPaymentLink: (body: any) => call('POST', '/payment_links', body),
    getPaymentLink: (id: string) => call('GET', `/payment_links/${encodeURIComponent(id)}`),
    cancelPaymentLink: (id: string) => call('POST', `/payment_links/${encodeURIComponent(id)}/cancel`),
  };
}
export type Razorpay = ReturnType<typeof razorpayClient>;
