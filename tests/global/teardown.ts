import { removeRunRoles } from "./role-cleanup";
export default async function globalTeardown() {
  await removeRunRoles();
}
