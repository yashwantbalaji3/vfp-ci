import { noteStart } from "./role-cleanup";
export default async function globalSetup() {
  await noteStart();
}
