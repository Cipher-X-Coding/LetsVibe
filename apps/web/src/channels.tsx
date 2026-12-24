import { Select } from './ui';

export type Channels = { id: string; name: string }[];

/** Which gateway group a report shows: '*' is the whole business, '' what is in no group. */
export function ChannelPick({ channels, value, onChange }: { channels: Channels; value: string; onChange: (v: string) => void }) {
  return (
    <Select label="دستهٔ درگاه" prefix="دسته: " className="report-pick" value={value} onChange={onChange}
      options={[['*', 'کل کسب‌وکار'] as const, ...channels.map((c) => [c.id, c.name] as const), ['', 'بدون دسته (مشترک)'] as const]} />
  );
}

/** The group something written down belongs to; nothing to choose while the owner has made no groups. */
export function ChannelField({ channels, value, onChange, label = 'دستهٔ درگاه' }: { channels: Channels; value: string; onChange: (v: string) => void; label?: string }) {
  if (!channels.length) return null;
  return (
    <Select label={label} prefix="برای: " value={value} onChange={onChange}
      options={[['', 'مشترک (بدون دسته)'] as const, ...channels.map((c) => [c.id, c.name] as const)]} />
  );
}

export const channelQuery = (channel: string) => (channel === '*' ? '' : `&channel=${encodeURIComponent(channel)}`);
