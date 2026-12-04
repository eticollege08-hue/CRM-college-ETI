export interface FileActor {
    userId: string;
    companyId: string;
}

export interface UploadedFileInput {
    buffer: Buffer;
    mimetype: string;
    originalname: string;
    size: number;
}

export interface FileMetadata {
    id: string;
    companyId: string;
    mimeType: string;
    size: number;
    originalName: string;
    uploadedById: string;
    createdAt: Date;
}

export interface CreateFileRecordInput {
    id: string;
    companyId: string;
    storagePath: string;
    mimeType: string;
    size: number;
    originalName: string;
    uploadedById: string;
}
