import type { Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { z } from 'zod';
export declare class HttpError extends Error {
    readonly status: ContentfulStatusCode;
    constructor(status: ContentfulStatusCode, message: string);
}
/** Parse and validate a JSON request body; throws a 400 HttpError with a readable message. */
export declare function body<T extends z.ZodType>(c: Context, schema: T): Promise<z.infer<T>>;
