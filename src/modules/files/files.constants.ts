export const MAX_FILE_SIZE = 5 * 1024 * 1024; // 5 MB
export const ALLOWED_MIME_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export const FILE_STORAGE_ENV = "FILE_STORAGE_DIR";
export const DEFAULT_FILE_STORAGE_DIR = "uploads";

export const FILE_MESSAGES = {
    UPLOADED: "File uploaded.",
    DELETED: "File deleted.",
    NOT_FOUND: "File not found.",
    FILE_REQUIRED: "File is required.",
    INVALID_FILE_TYPE: "Only JPEG, PNG, and WebP files are allowed.",
    FILE_TOO_LARGE: "File size exceeds the 5 MB limit.",
    EMPTY_FILE: "File cannot be empty.",
    FILE_IN_USE: "File is currently in use and cannot be deleted.",
} as const;
