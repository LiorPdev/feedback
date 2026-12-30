import { drizzle } from 'drizzle-orm/d1';
import { drizzle as drizzleProxy } from 'drizzle-orm/sqlite-proxy';
import { getCloudflareContext } from '@opennextjs/cloudflare';
import { users, songs, feedbacks, logs, creditCodes, listenEvents, usersRelations, songsRelations, feedbacksRelations, listenEventsRelations } from './schema';

const drizzleSchema = {
    users,
    songs,
    feedbacks,
    logs,
    creditCodes,
    listenEvents,
    usersRelations,
    songsRelations,
    feedbacksRelations,
    listenEventsRelations,
};

/**
 * Gets the Drizzle database client via Cloudflare D1.
 * - In local dev (when CLOUDFLARE_API_TOKEN is set in .env.local): connects directly
 *   to the remote production D1 database via Cloudflare's D1 HTTP API.
 * - In production (Cloudflare Pages/Workers): uses the native D1 binding (env.DB).
 */
export const getDb = async () => {
    const apiToken = process.env.CLOUDFLARE_API_TOKEN;
    if (apiToken) {
        const accountId =
            process.env.CLOUDFLARE_ACCOUNT_ID || '9c530885ad264c96d05babc5c7dc69a3';
        const databaseId =
            process.env.CLOUDFLARE_D1_DATABASE_ID || '4349e88b-a871-41ab-8085-930b01fb4ffc';

        return drizzleProxy(
            async (sql, params, method) => {
                const res = await fetch(
                    `https://api.cloudflare.com/client/v4/accounts/${accountId}/d1/database/${databaseId}/raw`,
                    {
                        method: 'POST',
                        headers: {
                            Authorization: `Bearer ${apiToken}`,
                            'Content-Type': 'application/json',
                        },
                        body: JSON.stringify({ sql, params }),
                        cache: 'no-store',
                    }
                );

                const json = (await res.json()) as {
                    success: boolean;
                    errors?: Array<{ message: string }>;
                    result?: Array<{
                        results?: { rows?: unknown[][] };
                    }>;
                };

                if (!res.ok || !json.success) {
                    const msg =
                        json.errors?.map((e) => e.message).join('; ') ||
                        `D1 HTTP error ${res.status}`;
                    throw new Error(msg);
                }

                const rawRows = json.result?.[0]?.results?.rows ?? [];
                if (method === 'get') {
                    return { rows: (rawRows[0] ?? undefined) as unknown[] };
                }
                return { rows: rawRows };
            },
            { schema: drizzleSchema }
        ) as unknown as ReturnType<typeof drizzle<typeof drizzleSchema>>;
    }

    const context = await getCloudflareContext({ async: true }) as unknown as { env: Record<string, unknown> };
    const env = context?.env;
    
    if (!env?.DB) {
        const availableKeys = env ? Object.keys(env).join(", ") : "none (env is undefined)";
        throw new Error(
            `D1 database binding (DB) not found in Cloudflare context. ` +
            `Available bindings/env keys: [${availableKeys}]. ` +
            `Check your wrangler.json or Cloudflare dashboard bindings.`
        );
    }
    return drizzle(env.DB as Parameters<typeof drizzle>[0], { schema: drizzleSchema });
};