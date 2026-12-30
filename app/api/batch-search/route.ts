import { localApi, localOnly } from "../local-only";

export const GET = localOnly(localApi?.batch, "GET");
export const POST = localOnly(localApi?.batch, "POST");
export const DELETE = localOnly(localApi?.batch, "DELETE");
