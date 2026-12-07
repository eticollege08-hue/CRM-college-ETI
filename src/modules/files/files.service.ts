import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

import { PrismaClientKnownRequestError } from "@prisma/client/runtime/library";

import { HttpStatus } from "#constants/http-status.constants.js";
import { ApiError } from "#utils/error.util.js";

import {
    ALLOWED_MIME_TYPES,
    DEFAULT_FILE_STORAGE_DIR,
    FILE_MESSAGES,
    FILE_STORAGE_ENV,
    MAX_FILE_SIZE,
} from "./files.constants.js";
import { filesRepository } from "./files.repository.js";

import type { FilesRepository } from "./files.repository.js";
import type { FileActor, FileMetadata, UploadedFileInput } from "./files.types.js";

function getStorageRoot(): string {
    const configured = process.env[FILE_STORAGE_ENV]?.trim();
    return path.resolve(configured || DEFAULT_FILE_STORAGE_DIR);
}

function hasValidImageSignature(mimeType: string, bytes: Buffer): boolean {
    if (mimeType === "image/png") {
        return bytes.length >= 8 && bytes.subarray(0, 8).toString("hex") === "89504e470d0a1a0a";
    }
    if (mimeType === "image/jpeg") {
        return bytes.length >= 3 && bytes.subarray(0, 3).toString("hex") === "ffd8ff";
    }
    if (mimeType === "image/webp") {
        return (
            bytes.length >= 12 &&
            bytes.toString("ascii", 0, 4) === "RIFF" &&
            bytes.toString("ascii", 8, 12) === "WEBP"
        );
    }
    return false;
}

function sanitizeOriginalName(name: string): string {
    const base = path
        .basename(name)
        .replace(/[\r\n"\\]/g, "_")
        .trim();
    return base || "file";
}

function resolveStoragePath(storageRoot: string, relativePath: string): string {
    const resolved = path.resolve(storageRoot, relativePath);
    const relative = path.relative(storageRoot, resolved);
    if (relative.startsWith("..") || path.isAbsolute(relative)) {
        throw new ApiError(HttpStatus.BAD_REQUEST, FILE_MESSAGES.NOT_FOUND);
    }
    return resolved;
}

export class FilesService {
    constructor(private readonly repository: FilesRepository = filesRepository) {}

    async upload(actor: FileActor, file: UploadedFileInput | undefined): Promise<FileMetadata> {
        if (!file) {
            throw new ApiError(HttpStatus.BAD_REQUEST, FILE_MESSAGES.FILE_REQUIRED);
        }
        if (file.size <= 0 || file.buffer.length === 0) {
            throw new ApiError(HttpStatus.BAD_REQUEST, FILE_MESSAGES.EMPTY_FILE);
        }
        if (file.size > MAX_FILE_SIZE || file.buffer.length > MAX_FILE_SIZE) {
            throw new ApiError(HttpStatus.PAYLOAD_TOO_LARGE, FILE_MESSAGES.FILE_TOO_LARGE);
        }
        if (
            !ALLOWED_MIME_TYPES.some((allowed) => allowed === file.mimetype) ||
            !hasValidImageSignature(file.mimetype, file.buffer)
        ) {
            throw new ApiError(HttpStatus.UNSUPPORTED_MEDIA_TYPE, FILE_MESSAGES.INVALID_FILE_TYPE);
        }

        const id = randomUUID();
        const relativePath = path.join(actor.companyId, id);
        const storageRoot = getStorageRoot();
        const absolutePath = resolveStoragePath(storageRoot, relativePath);

        await fs.mkdir(path.dirname(absolutePath), { recursive: true });
        await fs.writeFile(absolutePath, file.buffer);

        try {
            return await this.repository.create({
                id,
                companyId: actor.companyId,
                storagePath: relativePath,
                mimeType: file.mimetype,
                size: file.buffer.length,
                originalName: sanitizeOriginalName(file.originalname),
                uploadedById: actor.userId,
            });
        } catch (err) {
            await fs.unlink(absolutePath).catch(() => undefined);
            throw err;
        }
    }

    list(companyId: string): Promise<FileMetadata[]> {
        return this.repository.findAll(companyId);
    }

    async getMetadata(id: string, companyId: string): Promise<FileMetadata> {
        const file = await this.repository.findById(id, companyId);
        if (!file) {
            throw new ApiError(HttpStatus.NOT_FOUND, FILE_MESSAGES.NOT_FOUND);
        }
        return file;
    }

    async download(id: string, companyId: string): Promise<{ file: FileMetadata; buffer: Buffer }> {
        const record = await this.repository.findWithStoragePath(id, companyId);
        if (!record) {
            throw new ApiError(HttpStatus.NOT_FOUND, FILE_MESSAGES.NOT_FOUND);
        }

        const absolutePath = resolveStoragePath(getStorageRoot(), record.storagePath);
        let buffer: Buffer;
        try {
            buffer = await fs.readFile(absolutePath);
        } catch (err) {
            if (err instanceof Error && "code" in err && err.code === "ENOENT") {
                throw new ApiError(HttpStatus.NOT_FOUND, FILE_MESSAGES.NOT_FOUND);
            }
            throw err;
        }

        return {
            file: {
                id: record.id,
                companyId: record.companyId,
                mimeType: record.mimeType,
                size: record.size,
                originalName: record.originalName,
                uploadedById: record.uploadedById,
                createdAt: record.createdAt,
            },
            buffer,
        };
    }

    async remove(id: string, companyId: string): Promise<void> {
        let deleted: { id: string; storagePath: string };
        try {
            deleted = await this.repository.delete(id, companyId);
        } catch (err) {
            if (err instanceof PrismaClientKnownRequestError) {
                if (err.code === "P2025") {
                    throw new ApiError(HttpStatus.NOT_FOUND, FILE_MESSAGES.NOT_FOUND);
                }
                if (err.code === "P2003") {
                    throw new ApiError(HttpStatus.CONFLICT, FILE_MESSAGES.FILE_IN_USE);
                }
            }
            throw err;
        }

        const absolutePath = resolveStoragePath(getStorageRoot(), deleted.storagePath);
        await fs.unlink(absolutePath).catch((err: unknown) => {
            if (err instanceof Error && "code" in err && err.code === "ENOENT") {
                return;
            }
            throw err;
        });
    }
}

export const filesService = new FilesService();
