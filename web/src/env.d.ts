declare module "virtual:documents" {
  const documents: Record<
    | import("../../src/contract/index.ts").OperationName
    | import("../../src/contract/index.ts").QueryName,
    string
  >;
  export default documents;
}
