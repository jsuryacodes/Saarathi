import { useEffect, useState } from 'react';
import { createSaarathiClient, type ClientOptions, type SaarathiClient } from './index';

let shared: SaarathiClient | undefined;

/** One client per page. Options only apply on the first call. */
export function getSaarathiClient(opts: ClientOptions = { app: 'web' }): SaarathiClient {
  return (shared ??= createSaarathiClient(opts));
}

/**
 * `installed` is undefined while checking, then true/false.
 * `connected` / `busy` follow the extension's saarathi.status messages.
 */
export function useSaarathi(opts?: ClientOptions) {
  const client = getSaarathiClient(opts);
  const [installed, setInstalled] = useState<boolean | undefined>(undefined);
  const [status, setStatus] = useState(client.status);

  useEffect(() => {
    let live = true;
    void client.isInstalled().then((ok) => live && setInstalled(ok));
    const off = client.onStatus(setStatus);
    return () => {
      live = false;
      off();
    };
  }, [client]);

  return {
    client,
    installed,
    status,
    connected: status?.connected ?? false,
    busy: status?.busy ?? false,
    startTask: client.startTask,
  };
}
