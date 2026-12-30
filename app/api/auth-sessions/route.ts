import { localApi, localOnly } from "../local-only";

export const DELETE = localOnly(localApi?.auth, "DELETE");
export const GET = localOnly(localApi?.auth, "GET");
export const POST = localOnly(localApi?.auth, "POST");
export const PUT = localOnly(localApi?.auth, "PUT");
