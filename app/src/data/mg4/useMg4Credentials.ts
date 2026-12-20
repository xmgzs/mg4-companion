import { useCallback, useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  loadCredentials, saveCredentials, clearCredentials, type Mg4Credentials,
} from './credentials.ts';

export const MG4_STATE_QUERY_KEY = ['mg4', 'state'] as const;
export const MG4_VEHICLES_QUERY_KEY = ['mg4', 'vehicles'] as const;

/** 管理 MG4 凭证的 Hook：读取、保存、清除，并在变更时失效相关车况缓存。 */
export function useMg4Credentials() {
  const qc = useQueryClient();
  const [credentials, setCredentials] = useState<Mg4Credentials | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let live = true;
    loadCredentials().then(value => {
      if (live) { setCredentials(value); setLoading(false); }
    }).catch(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, []);

  const save = useCallback(async (input: Pick<Mg4Credentials, 'token' | 'vin' | 'userId' | 'pin'>) => {
    const next = await saveCredentials(input);
    setCredentials(next);
    qc.removeQueries({ queryKey: MG4_STATE_QUERY_KEY });
    qc.removeQueries({ queryKey: MG4_VEHICLES_QUERY_KEY });
    return next;
  }, [qc]);

  const clear = useCallback(async () => {
    await clearCredentials();
    setCredentials(null);
    qc.removeQueries({ queryKey: MG4_STATE_QUERY_KEY });
    qc.removeQueries({ queryKey: MG4_VEHICLES_QUERY_KEY });
  }, [qc]);

  return { credentials, loading, save, clear, configured: !!credentials };
}
