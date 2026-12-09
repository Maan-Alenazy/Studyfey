/// <reference types="vite/client" />

declare module '*?url' {
  const src: string;
  export default src;
}

declare module 'sql.js' {
  export interface SqlJsQueryResult {
    columns: string[];
    values: Array<Array<number | string | Uint8Array | null>>;
  }

  export interface SqlJsDatabase {
    exec(sql: string): SqlJsQueryResult[];
    run(sql: string, params?: Array<number | string | Uint8Array | null>): SqlJsDatabase;
    export(): Uint8Array;
    close(): void;
  }

  export interface SqlJsStatic {
    Database: new (data?: ArrayLike<number> | Buffer | null) => SqlJsDatabase;
  }

  export interface SqlJsConfig {
    locateFile?: (file: string, prefix?: string) => string;
    wasmBinary?: ArrayBuffer | Uint8Array;
  }

  export default function initSqlJs(config?: SqlJsConfig): Promise<SqlJsStatic>;
}
