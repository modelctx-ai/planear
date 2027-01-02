declare module "virtual:documents" {
  const documents: Record<
    | import("../../src/contract/index.ts").OperationName
    | import("../../src/contract/index.ts").QueryName,
    string
  >;
  export default documents;
  /** 接口变化时随之变化。 */
  export const version: string;
}
