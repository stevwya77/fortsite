export const frontend = new sst.aws.StaticSite("Frontend", {
    path: "packages/frontend",
    build: {
      output: "dist",
      command: "bun run build",
    },
    environment: {
        //
    },
  })