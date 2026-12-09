import { io, type Socket } from 'socket.io-client';
import type { AddressInfo } from 'node:net';
import {
  createTestApp,
  login,
  makeApprovedDriver,
  setDriverStatus,
  type TestContext,
} from './setup/test-app.js';

describe('Unified app: Passenger ↔ Driver mode switching (backend-enforced)', () => {
  let ctx: TestContext;
  beforeAll(async () => {
    ctx = await createTestApp();
  });
  afterAll(async () => {
    await ctx.close();
  });

  it('refuses Driver Mode to users without an approved driver profile', async () => {
    const t = await login(ctx);
    const res = await ctx.http().post('/v1/me/mode').auth(t.accessToken, { type: 'bearer' }).send({ mode: 'DRIVER' }).expect(403);
    expect(res.body.code).toBe('DRIVER_NOT_APPROVED');
  });

  it('refuses Driver Mode while the application is only pending review', async () => {
    const t = await login(ctx);
    await makeApprovedDriver(ctx, t.user.id);
    await setDriverStatus(ctx, t.user.id, 'PENDING_REVIEW');
    const res = await ctx.http().post('/v1/me/mode').auth(t.accessToken, { type: 'bearer' }).send({ mode: 'DRIVER' }).expect(403);
    expect(res.body.code).toBe('DRIVER_NOT_APPROVED');
  });

  it('driver endpoints reject Passenger-mode tokens', async () => {
    const t = await login(ctx);
    await makeApprovedDriver(ctx, t.user.id);
    const res = await ctx.http().get('/v1/driver/profile').auth(t.accessToken, { type: 'bearer' }).expect(403);
    expect(res.body.code).toBe('WRONG_MODE');
  });

  it('approved drivers switch modes within the same account and session', async () => {
    const t = await login(ctx);
    const driverProfileId = await makeApprovedDriver(ctx, t.user.id);

    const me = await ctx.http().get('/v1/me').auth(t.accessToken, { type: 'bearer' }).expect(200);
    expect(me.body.availableModes).toEqual(['PASSENGER', 'DRIVER']);

    const sw = await ctx.http().post('/v1/me/mode').auth(t.accessToken, { type: 'bearer' }).send({ mode: 'DRIVER' }).expect(200);
    expect(sw.body.user.activeMode).toBe('DRIVER');
    expect(sw.body).not.toHaveProperty('refreshToken');

    const profile = await ctx.http().get('/v1/driver/profile').auth(sw.body.accessToken, { type: 'bearer' }).expect(200);
    expect(profile.body.driverProfileId).toBe(driverProfileId);

    // The mode is stored on the session, so a refresh keeps Driver Mode.
    const refreshed = await ctx.http().post('/v1/auth/refresh').send({ refreshToken: t.refreshToken }).expect(200);
    expect(refreshed.body.user.activeMode).toBe('DRIVER');

    const back = await ctx.http().post('/v1/me/mode').auth(refreshed.body.accessToken, { type: 'bearer' }).send({ mode: 'PASSENGER' }).expect(200);
    expect(back.body.user.activeMode).toBe('PASSENGER');
    await ctx.http().get('/v1/driver/profile').auth(back.body.accessToken, { type: 'bearer' }).expect(403);
  });

  it('a suspension takes effect on the next driver request, and refresh falls back to Passenger', async () => {
    const t = await login(ctx);
    await makeApprovedDriver(ctx, t.user.id);
    const sw = await ctx.http().post('/v1/me/mode').auth(t.accessToken, { type: 'bearer' }).send({ mode: 'DRIVER' }).expect(200);

    await setDriverStatus(ctx, t.user.id, 'SUSPENDED');
    const res = await ctx.http().get('/v1/driver/profile').auth(sw.body.accessToken, { type: 'bearer' }).expect(403);
    expect(res.body.code).toBe('DRIVER_SUSPENDED');

    const refreshed = await ctx.http().post('/v1/auth/refresh').send({ refreshToken: t.refreshToken }).expect(200);
    expect(refreshed.body.user.activeMode).toBe('PASSENGER');
    expect(refreshed.body.user.availableModes).toEqual(['PASSENGER']);

    const again = await ctx.http().post('/v1/me/mode').auth(refreshed.body.accessToken, { type: 'bearer' }).send({ mode: 'DRIVER' }).expect(403);
    expect(again.body.code).toBe('DRIVER_SUSPENDED');
  });

  describe('realtime', () => {
    let socket: Socket | undefined;
    afterEach(() => socket?.disconnect());

    async function listeningPort(): Promise<number> {
      const server = ctx.app.getHttpServer();
      if (!server.listening) await new Promise<void>((r) => server.listen(0, () => r()));
      return (server.address() as AddressInfo).port;
    }

    async function connect(token: string): Promise<Socket> {
      const port = await listeningPort();
      const s = io(`http://127.0.0.1:${port}/realtime`, { auth: { token }, transports: ['websocket'] });
      await new Promise<void>((resolve, reject) => {
        s.on('connect', () => resolve());
        s.on('connect_error', reject);
      });
      return s;
    }

    it('pushes session.mode_changed to the device after a switch', async () => {
      const t = await login(ctx);
      await makeApprovedDriver(ctx, t.user.id);
      socket = await connect(t.accessToken);
      const received = new Promise<{ type: string; data: { mode: string } }>((resolve) =>
        socket!.on('session.mode_changed', resolve),
      );
      await ctx.http().post('/v1/me/mode').auth(t.accessToken, { type: 'bearer' }).send({ mode: 'DRIVER' }).expect(200);
      const event = await received;
      expect(event.type).toBe('session.mode_changed');
      expect(event.data.mode).toBe('DRIVER');
    });

    it('disconnects sockets of a session that logs out', async () => {
      const t = await login(ctx);
      socket = await connect(t.accessToken);
      const disconnected = new Promise<void>((r) => socket!.on('disconnect', () => r()));
      await ctx.http().post('/v1/auth/logout').auth(t.accessToken, { type: 'bearer' }).expect(204);
      await disconnected;
    });

    it('refuses sockets without a valid token', async () => {
      const port = await listeningPort();
      socket = io(`http://127.0.0.1:${port}/realtime`, {
        auth: { token: 'not-a-token' },
        transports: ['websocket'],
        reconnection: false,
      });
      const outcome = await new Promise<string>((resolve) => {
        socket!.on('error', (e: { code: string }) => resolve(e.code));
        socket!.on('connect_error', () => resolve('connect_error'));
      });
      expect(['UNAUTHENTICATED', 'connect_error']).toContain(outcome);
      await new Promise<void>((resolve) =>
        socket!.connected ? socket!.on('disconnect', () => resolve()) : resolve(),
      );
    });
  });
});
