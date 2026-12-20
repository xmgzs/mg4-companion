import { useCallback } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  loadCredentials, saveCredentials, clearCredentials, type Mg4Credentials,
} from './credentials.ts';

export const MG4_STATE_QUERY_KEY = ['mg4', 'state'] as const;
export const MG4_VEHICLES_QUERY_KEY = ['mg4', 'vehicles'] as const;
export const MG4_CREDENTIALS_QUERY_KEY = ['mg4', 'credentials'] as const;

/**
 * 管理 MG4 凭证的 Hook：读取、保存、清除，并在变更时失效相关车况缓存。
 * 凭证放在 React Query 缓存里，连接页与主上下文共享同一份，保存后主界面立即生效。
 */
export function useMg4Credentials() {
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: MG4_CREDENTIALS_QUERY_KEY,
    queryFn: async (): Promise<Mg4Credentials | null> => (await loadCredentials()) ?? null,
    staleTime: Infinity,
    gcTime: Infinity,
    networkMode: 'always',
  });

  const save = useCallback(async (input: Pick<Mg4Credentials, 'token' | 'vin' | 'userId' | 'pin'>) => {
    const next = await saveCredentials(input);
    qc.setQueryData(MG4_CREDENTIALS_QUERY_KEY, next);
    qc.removeQueries({ queryKey: MG4_STATE_QUERY_KEY });
    qc.removeQueries({ queryKey: MG4_VEHICLES_QUERY_KEY });
    return next;
  }, [qc]);

  const clear = useCallback(async () => {
    await clearCredentials();
    qc.setQueryData(MG4_CREDENTIALS_QUERY_KEY, null);
    qc.removeQueries({ queryKey: MG4_STATE_QUERY_KEY });
    qc.removeQueries({ queryKey: MG4_VEHICLES_QUERY_KEY });
  }, [qc]);

  const credentials = query.data ?? null;
  return { credentials, loading: query.isPending, save, clear, configured: !!credentials };
}
