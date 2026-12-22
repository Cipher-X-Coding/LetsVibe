/** SMS.ir "verify" send: a template approved in their panel, delivered on service lines. https://sms.ir/rest-api/ */
export interface SmsConfig { apiKey: string; templateId: number; parameter: string; url: string }

/** `rejected` means the provider refused, so nothing was sent; otherwise it may still arrive. */
export class SmsError extends Error {
  constructor(message: string, readonly rejected: boolean) {
    super(message);
  }
}

export async function sendCode(sms: SmsConfig, mobile: string, code: string): Promise<void> {
  let res: Response;
  try {
    res = await fetch(`${sms.url}/v1/send/verify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json', 'x-api-key': sms.apiKey },
      body: JSON.stringify({ mobile, templateId: sms.templateId, parameters: [{ name: sms.parameter, value: code }] }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch (e) {
    throw new SmsError(`no answer from SMS.ir (${(e as Error).name})`, false);
  }
  const body = await res.json().catch(() => null) as { status?: number; message?: string } | null;
  if (!res.ok || body?.status !== 1) {
    throw new SmsError(`SMS.ir refused: HTTP ${res.status}, status ${body?.status ?? '-'} ${body?.message ?? ''}`, true);
  }
}
