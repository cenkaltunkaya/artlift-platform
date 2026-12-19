export declare const DYNAMIC_AUDIT_ACTIONS: Record<string, string[]>;
export declare function collectAuditActions(apiSrcDir: string): { actions: string[]; unknownTemplates: string[] };
export declare function hasAuditLabel(messages: unknown, action: string): boolean;
