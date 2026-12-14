import type { z } from "zod";
import type {
    roomCreateSchema,
    roomDeleteQuerySchema,
    roomListQuerySchema,
    roomUpdateSchema,
} from "./rooms.schema.js";

export type RoomCreateInput = z.infer<typeof roomCreateSchema>;
export type RoomUpdateInput = z.infer<typeof roomUpdateSchema>;
export type RoomListQuery = z.infer<typeof roomListQuerySchema>;
export type RoomDeleteQuery = z.infer<typeof roomDeleteQuerySchema>;

export interface RoomRecordWrite {
    name: string;
    description: string | null;
    capacity: number;
    tags: string[];
}

export interface RoomTagCatalog {
    predefined: readonly string[];
    custom: string[];
    all: string[];
}
