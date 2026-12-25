import { api } from './api';

export const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

export async function currentSubscription() {
  if (!pushSupported()) return null;
  return (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription() ?? null;
}

const bytes = (base64: string) => Uint8Array.from(atob(base64.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

export async function subscribeDevice(publicKey: string) {
  if (await Notification.requestPermission() !== 'granted') throw new Error('اجازهٔ اعلان داده نشد');
  const registration = await navigator.serviceWorker.getRegistration();
  if (!registration) throw new Error('مرورگر اجازهٔ اعلان به این نشانی نمی‌دهد؛ سایت باید گواهی معتبر داشته باشد');
  const key = bytes(publicKey);
  const held = await registration.pushManager.getSubscription();
  // One made for another server's key, say before a restore, cannot be reused.
  if (held && String(new Uint8Array(held.options.applicationServerKey!)) !== String(key)) await held.unsubscribe();
  try {
    return await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  } catch {
    throw new Error('مرورگر نتوانست به سرویس اعلان وصل شود (احتمالاً از ایران بسته است)');
  }
}

/** Revoke this device on the server (in every workspace) and in the browser. */
export const forgetDevice = async (endpoint?: string) => {
  let subscription: Awaited<ReturnType<typeof currentSubscription>> = null;
  try { subscription = await currentSubscription(); }
  catch (error) { if (!endpoint) throw error; }
  const address = endpoint ?? subscription?.endpoint;
  try {
    if (address) await api('push', 'DELETE', { endpoint: address });
  } finally {
    await subscription?.unsubscribe();
  }
};
