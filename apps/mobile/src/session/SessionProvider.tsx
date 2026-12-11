import { AppMode, REALTIME_NAMESPACE, type MeResponse, type RealtimeEnvelope } from '@vrumbora/contracts';
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { io, type Socket } from 'socket.io-client';
import { api } from '../lib/api';
import { API_URL } from '../lib/config';
import { driverApplicationEvents } from '../lib/driver-events';
import { registerForPush, unregisterPush } from '../lib/push';
import { RIDE_EVENT_NAMES, rideEvents } from '../lib/ride-events';

type SessionState =
  | { status: 'loading' }
  | { status: 'signedOut' }
  | { status: 'signedIn'; me: MeResponse };

interface SessionContextValue {
  state: SessionState;
  requestOtp: (phone: string) => Promise<{ phoneE164: string; resendAfterSec: number }>;
  verifyOtp: (phone: string, code: string) => Promise<void>;
  /** Asks the server to switch mode. The UI only changes once the server agrees. */
  switchMode: (mode: AppMode) => Promise<void>;
  refreshMe: () => Promise<void>;
  logout: () => Promise<void>;
}

const SessionContext = createContext<SessionContextValue | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<SessionState>({ status: 'loading' });
  const socketRef = useRef<Socket | null>(null);
  const lastSocketRefreshRef = useRef(0);

  const disconnectSocket = useCallback(() => {
    socketRef.current?.disconnect();
    socketRef.current = null;
  }, []);

  const signOutLocally = useCallback(() => {
    disconnectSocket();
    setState({ status: 'signedOut' });
  }, [disconnectSocket]);

  const refreshMe = useCallback(async () => {
    const me = await api.me();
    setState({ status: 'signedIn', me });
  }, []);

  /** (Re)connects the realtime socket with the current access token (mode is in the token). */
  const connectSocket = useCallback(() => {
    disconnectSocket();
    const token = api.getAccessToken();
    if (!token) return;
    const socket = io(`${API_URL}${REALTIME_NAMESPACE}`, {
      auth: { token },
      transports: ['websocket'],
    });
    socket.on('session.mode_changed', (_e: RealtimeEnvelope<'session.mode_changed'>) => {
      void refreshMe();
    });
    // Approval or suspension changes which modes the server allows: reload `me`.
    socket.on('driver.approval_updated', () => {
      void refreshMe();
      driverApplicationEvents.emit();
    });
    socket.on('driver.document_reviewed', () => driverApplicationEvents.emit());
    for (const name of RIDE_EVENT_NAMES) {
      socket.on(name, (e: RealtimeEnvelope) => rideEvents.emit(name, e.data as never));
    }
    socket.on('session.revoked', () => {
      void api.clearTokens().then(signOutLocally);
    });
    socket.on('connect_error', async () => {
      // Token probably expired: refresh, then reconnect with the new token. At most once
      // a minute, so a socket failing for another reason can't loop through refreshes.
      if (Date.now() - lastSocketRefreshRef.current < 60_000) return;
      lastSocketRefreshRef.current = Date.now();
      if (await api.tryRefresh()) connectSocket();
    });
    socketRef.current = socket;
  }, [disconnectSocket, refreshMe, signOutLocally]);

  // Restore a session from the keystore on app start.
  useEffect(() => {
    api.onSessionEnd(() => signOutLocally());
    void (async () => {
      if (await api.tryRefresh()) {
        await refreshMe().catch(signOutLocally);
        connectSocket();
      } else {
        setState({ status: 'signedOut' });
      }
    })();
    return disconnectSocket;
  }, [connectSocket, disconnectSocket, refreshMe, signOutLocally]);

  // Push notifications follow the signed-in account (asked once, after sign-in).
  const signedIn = state.status === 'signedIn';
  useEffect(() => {
    if (signedIn) void registerForPush();
  }, [signedIn]);

  const value = useMemo<SessionContextValue>(
    () => ({
      state,
      requestOtp: async (phone) => {
        const res = await api.requestOtp(phone);
        return { phoneE164: res.phoneE164, resendAfterSec: res.resendAfterSec };
      },
      verifyOtp: async (phone, code) => {
        const tokens = await api.verifyOtp(phone, code);
        setState({ status: 'signedIn', me: tokens.user });
        connectSocket();
      },
      switchMode: async (mode) => {
        const res = await api.switchMode(mode);
        setState({ status: 'signedIn', me: res.user });
        connectSocket(); // join/leave driver rooms according to the new token
      },
      refreshMe,
      logout: async () => {
        await unregisterPush();
        await api.logout();
        signOutLocally();
      },
    }),
    [state, connectSocket, refreshMe, signOutLocally],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionContextValue {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error('useSession must be used inside SessionProvider');
  return ctx;
}

export function useMe(): MeResponse {
  const { state } = useSession();
  if (state.status !== 'signedIn') throw new Error('useMe requires a signed-in session');
  return state.me;
}
