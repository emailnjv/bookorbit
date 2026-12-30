import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { hash } from 'bcryptjs';
import { Permission } from '@bookorbit/types';
import { closeE2EContext, createE2EContext } from './e2e/app-harness';
import * as schema from '../src/db/schema';

// Opt-in cross-checkout test. No production endpoints and no real vault paths.
// The test runner uses the same HTTP routes, global guards and pipes as BookOrbit.
it.skipIf(process.env.BOOKORBIT_VOCABULARY_RC !== '1')(
  'rehearses two Bandwidth concepts across the three built Obsidian plugins',
  async () => {
    const target = new URL(process.env.DATABASE_URL!);
    expect(target.hostname).toBe('127.0.0.1');
    expect(target.pathname).toBe('/bandwidth_rc_e2e');
    expect(process.env.DATABASE_URL).toBe(process.env.E2E_DATABASE_URL);
    const ctx = await createE2EContext({ isolateAppData: true });
    try {
      for (const migrate of [false, true]) {
        const username = 'rc-' + randomUUID().slice(0, 12);
        const password = 'Rc!' + randomUUID();
        const [owner] = await ctx.db
          .insert(schema.users)
          .values({
            username,
            name: username,
            passwordHash: await hash(password, 4),
            isDefaultPassword: false,
            isSuperuser: false,
            provisioningMethod: 'local',
          })
          .returning({ id: schema.users.id });
        await ctx.db
          .insert(schema.userPermissions)
          .values([Permission.ApiKeys, Permission.Vocabulary].map((permissionName) => ({ userId: owner.id, permissionName })));
        const login = await ctx.app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { username, password } });
        expect(login.statusCode).toBe(200);
        const session = (login.json() as { accessToken: string }).accessToken;
        const issue = async (name: string, access: 'read' | 'write') => {
          const response = await ctx.app.inject({
            method: 'POST',
            url: '/api/v1/api-keys',
            headers: { authorization: 'Bearer ' + session },
            payload: { name, access, permissions: [Permission.Vocabulary] },
          });
          if (response.statusCode !== 201) throw Error('Test key not issued ' + response.statusCode + ' ' + response.body);
          return (response.json() as { token: string }).token;
        };
        const keys = [await issue('Desk', 'write'), await issue('Mobile', 'write'), await issue('Reader', 'read')];
        const request = async (method: 'GET' | 'PATCH' | 'POST', path: string, body: Record<string, unknown> | undefined, key: string = session) => {
          if (!path.startsWith('/api/v1/')) throw Error('Test accepts local API routes only');
          const response = await ctx.app.inject({ method, url: path, headers: { authorization: 'Bearer ' + key }, payload: body });
          return { status: response.statusCode, json: response.json() as unknown };
        };
        const run = createRequire(resolve(process.cwd(), 'package.json'))(
          resolve(process.cwd(), '../../obsidian-bookorbit-sync/scripts/bandwidth-rc.cjs'),
        ) as (args: object) => Promise<unknown>;
        const evidence = await run({ request, keys, userId: owner.id, migrate, root: ctx.isolatedAppData!.path });
        console.log('RC_EVIDENCE ' + JSON.stringify(evidence));
      }
    } finally {
      await closeE2EContext(ctx);
    }
  },
  120000,
);
