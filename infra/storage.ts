// infra/storage.ts
export const bucket = new sst.aws.Bucket("ExamFiles", {
    public: false,
  });