import { useCallback, useEffect, useRef, useState } from 'react';

export const MAX_IMAGES = 10;
const MAX_IMAGE_SIZE = 5 * 1024 * 1024;
const SUPPORTED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
export const MAX_FILES = 5;
const MAX_FILE_SIZE = 10 * 1024 * 1024;
const SUPPORTED_FILE_TYPES = [
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/pdf',
];

export default function useChatAttachments({ setError }) {
  const [images, setImages] = useState([]);
  const [files, setFiles] = useState([]);
  const [pendingImageReads, setPendingImageReads] = useState(0);
  const [isAttachMenuOpen, setIsAttachMenuOpen] = useState(false);
  const imagesRef = useRef([]);
  const filesRef = useRef([]);
  const imageReadQueueRef = useRef(Promise.resolve());
  const imagePreviewsRef = useRef([]);
  const imageFileInputRef = useRef(null);
  const fileFileInputRef = useRef(null);
  const attachmentMenuRef = useRef(null);

  useEffect(() => {
    if (!isAttachMenuOpen) return undefined;

    function handlePointerDown(event) {
      if (!attachmentMenuRef.current?.contains(event.target)) {
        setIsAttachMenuOpen(false);
      }
    }

    function handleKeyDown(event) {
      if (event.key === 'Escape') setIsAttachMenuOpen(false);
    }

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isAttachMenuOpen]);

  const replaceImages = useCallback((nextImages) => {
    const next = typeof nextImages === 'function' ? nextImages(imagesRef.current) : nextImages;
    imagesRef.current = next;
    setImages(next);
  }, []);

  const handleImageFiles = useCallback((files) => {
    if (!files?.length) return;
    setError(null);
    const accepted = [];
    for (const file of files) {
      if (!SUPPORTED_IMAGE_TYPES.includes(file.type)) {
        setError('Formato no compatible. Adjuntá imágenes JPEG, PNG, WebP o GIF.');
        continue;
      }
      if (file.size > MAX_IMAGE_SIZE) {
        setError(`La imagen ${file.name || ''} supera el límite de 5 MB.`.trim());
        continue;
      }
      accepted.push(file);
    }
    if (!accepted.length) return;

    setPendingImageReads(count => count + 1);
    const task = imageReadQueueRef.current.then(async () => {
      const remaining = Math.max(0, MAX_IMAGES - imagesRef.current.length);
      if (remaining === 0) {
        setError(`Podés adjuntar hasta ${MAX_IMAGES} imágenes por mensaje.`);
        return;
      }
      if (accepted.length > remaining) {
        setError(`Podés adjuntar hasta ${MAX_IMAGES} imágenes por mensaje; se agregaron las primeras ${remaining}.`);
      }
      const selected = accepted.slice(0, remaining);
      const loaded = await Promise.all(selected.map(async file => ({
        dataUrl: await fileAsDataUrl(file),
        name: file.name || 'Imagen pegada',
      })));
      replaceImages(current => [...current, ...loaded]);
    }).catch(() => {
      setError('No se pudo leer una imagen. Probá con otro archivo.');
    });
    imageReadQueueRef.current = task;
    void task.finally(() => setPendingImageReads(count => Math.max(0, count - 1)));
  }, [replaceImages, setError]);

  const handlePaste = useCallback((event, disabled = false) => {
    if (disabled) return;
    const files = [...(event.clipboardData?.items ?? [])]
      .filter(item => item.type.startsWith('image/'))
      .map(item => item.getAsFile())
      .filter(Boolean);
    if (!files.length) return;
    event.preventDefault();
    handleImageFiles(files);
  }, [handleImageFiles]);

  const handleFileSelection = useCallback((event) => {
    const files = [...(event.target.files ?? [])];
    event.target.value = '';
    setIsAttachMenuOpen(false);
    if (files.length) handleImageFiles(files);
  }, [handleImageFiles]);

  const replaceFiles = useCallback((nextFiles) => {
    const next = typeof nextFiles === 'function' ? nextFiles(filesRef.current) : nextFiles;
    filesRef.current = next;
    setFiles(next);
  }, []);

  const handleFileAttachments = useCallback((selected) => {
    if (!selected?.length) return;
    setError(null);
    const accepted = [];
    for (const file of selected) {
      if (!SUPPORTED_FILE_TYPES.includes(file.type)) {
        setError('Formato no compatible. Adjuntá archivos XLSX, DOCX o PDF.');
        continue;
      }
      if (file.size > MAX_FILE_SIZE) {
        setError(`El archivo ${file.name || ''} supera el límite de 10 MB.`.trim());
        continue;
      }
      accepted.push(file);
    }
    if (!accepted.length) return;
    setPendingImageReads(count => count + 1);
    const task = imageReadQueueRef.current.then(async () => {
      const remaining = Math.max(0, MAX_FILES - filesRef.current.length);
      if (remaining === 0) {
        setError(`Podés adjuntar hasta ${MAX_FILES} archivos por mensaje.`);
        return;
      }
      const chosen = accepted.slice(0, remaining);
      const loaded = await Promise.all(chosen.map(async file => ({
        dataUrl: await fileAsDataUrl(file),
        mediaType: file.type,
        name: file.name || 'archivo',
      })));
      replaceFiles(current => [...current, ...loaded]);
    }).catch(() => {
      setError('No se pudo leer un archivo. Probá con otro.');
    });
    imageReadQueueRef.current = task;
    void task.finally(() => setPendingImageReads(count => Math.max(0, count - 1)));
  }, [replaceFiles, setError]);

  const handleFilePickerSelection = useCallback((event) => {
    const selected = [...(event.target.files ?? [])];
    event.target.value = '';
    setIsAttachMenuOpen(false);
    if (selected.length) handleFileAttachments(selected);
  }, [handleFileAttachments]);

  const clearFiles = useCallback(() => replaceFiles([]), [replaceFiles]);
  const removeFile = useCallback(index => replaceFiles(current => current.filter((_, fileIndex) => fileIndex !== index)), [replaceFiles]);

  const addLocalImagePreviews = useCallback((items) => {
    const previews = [...imagePreviewsRef.current];
    return items.map(message => {
      if (message.role !== 'user') return message;
      const previewIndex = previews.findIndex(preview => preview.content === message.content);
      if (previewIndex < 0) return message;
      const [preview] = previews.splice(previewIndex, 1);
      return { ...message, imageDataUrls: preview.dataUrls };
    });
  }, []);

  const rememberLocalImagePreview = useCallback((content, selectedImages) => {
    if (!selectedImages.length) return;
    imagePreviewsRef.current.push({ content, dataUrls: selectedImages.map(image => image.dataUrl) });
  }, []);
  const addImageDataUrl = useCallback((dataUrl, name = 'Imagen del resultado') => {
    if (imagesRef.current.length >= MAX_IMAGES) {
      setError(`Podés adjuntar hasta ${MAX_IMAGES} imágenes por mensaje.`);
      return;
    }
    // El backend rechaza >5 MB (413): cortamos acá con un mensaje claro.
    if (dataUrl.length * 0.75 > MAX_IMAGE_SIZE) {
      setError('La imagen supera el límite de 5 MB y no se puede adjuntar.');
      return;
    }
    replaceImages(current => [...current, { dataUrl, name }]);
  }, [replaceImages, setError]);

  const addFileDataUrl = useCallback((dataUrl, name, mediaType) => {
    if (filesRef.current.length >= MAX_FILES) {
      setError(`Podés adjuntar hasta ${MAX_FILES} archivos por mensaje.`);
      return;
    }
    if (dataUrl.length * 0.75 > MAX_FILE_SIZE) {
      setError('El archivo supera el límite de 10 MB y no se puede adjuntar.');
      return;
    }
    replaceFiles(current => [...current, { dataUrl, name, mediaType }]);
  }, [replaceFiles, setError]);

  const clearImages = useCallback(() => replaceImages([]), [replaceImages]);
  const removeImage = useCallback(index => replaceImages(current => current.filter((_, imageIndex) => imageIndex !== index)), [replaceImages]);

  return {
    images,
    files,
    pendingImageReads,
    isAttachMenuOpen,
    setIsAttachMenuOpen,
    clearImages,
    addImageDataUrl,
    addFileDataUrl,
    removeImage,
    handlePaste,
    handleFileSelection,
    handleFilePickerSelection,
    clearFiles,
    removeFile,
    fileFileInputRef,
    addLocalImagePreviews,
    rememberLocalImagePreview,
    imageFileInputRef,
    attachmentMenuRef,
  };
}

function fileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('Invalid image'));
    reader.onerror = () => reject(reader.error ?? new Error('Could not read image'));
    reader.readAsDataURL(file);
  });
}
