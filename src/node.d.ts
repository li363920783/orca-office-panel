// worker 用到的 Node 内置模块。仓库不带 @types/node（worker 跑在 Orca 自己的 Node 上），
// 所以只声明 worker.ts 真正调用到的那几个。
declare module 'node:child_process' {
  export function execFile(
    file: string,
    args: readonly string[],
    options: { env?: Record<string, string | undefined>; timeout?: number; shell?: boolean; maxBuffer?: number },
    callback: (error: Error | null, stdout: string, stderr: string) => void
  ): void
}

declare module 'node:path' {
  export const delimiter: string
  export function dirname(file: string): string
}

declare const process: {
  platform: string
  execPath: string
  env: Record<string, string | undefined>
}
