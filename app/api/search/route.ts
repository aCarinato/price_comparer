import { localApi, localOnly } from "../local-only";

export const POST = localOnly(localApi?.search, "POST");
