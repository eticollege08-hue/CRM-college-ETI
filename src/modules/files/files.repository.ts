import prisma from "#config/prisma.config.js";

import type { CreateFileRecordInput, FileMetadata } from "./files.types.js";
import type { PrismaClient } from "@prisma/client";

const fileMetadataSelect = {
    id: true,
    companyId: true,
    mimeType: true,
    size: true,
    originalName: true,
    uploadedById: true,
    createdAt: true,
} as const;

export class FilesRepository {
    constructor(private readonly db: PrismaClient = prisma) {}

    create(data: CreateFileRecordInput): Promise<FileMetadata> {
        return this.db.file.create({
            data,
            select: fileMetadataSelect,
        });
    }

    findAll(companyId: string): Promise<FileMetadata[]> {
        return this.db.file.findMany({
            where: { companyId },
            select: fileMetadataSelect,
            orderBy: { createdAt: "desc" },
        });
    }

    findById(id: string, companyId: string): Promise<FileMetadata | null> {
        return this.db.file.findFirst({
            where: { id, companyId },
            select: fileMetadataSelect,
        });
    }

    findWithStoragePath(
        id: string,
        companyId: string,
    ): Promise<(FileMetadata & { storagePath: string }) | null> {
        return this.db.file.findFirst({
            where: { id, companyId },
            select: {
                ...fileMetadataSelect,
                storagePath: true,
            },
        });
    }

    delete(id: string, companyId: string): Promise<{ id: string; storagePath: string }> {
        return this.db.file.delete({
            where: { id_companyId: { id, companyId } },
            select: {
                id: true,
                storagePath: true,
            },
        });
    }
}

export const filesRepository = new FilesRepository();
