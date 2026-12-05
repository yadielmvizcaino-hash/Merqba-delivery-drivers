import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

interface ProductImageLightboxProps {
  image: { src: string; alt: string } | null;
  onClose: () => void;
}

export const ProductImageLightbox: React.FC<ProductImageLightboxProps> = ({ image, onClose }) => {
  useEffect(() => {
    if (!image) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [image, onClose]);

  if (!image) return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={image.alt}
      onClick={(e) => {
        e.stopPropagation();
        onClose();
      }}
      className="fixed inset-0 z-[120] bg-black/85 backdrop-blur-sm flex items-center justify-center p-4 sm:p-6"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative max-w-2xl w-full flex flex-col items-center gap-3"
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Cerrar imagen ampliada"
          className="self-end w-11 h-11 rounded-full bg-surface border border-surfaceHighlight text-textMain hover:bg-surfaceElevated flex items-center justify-center transition-colors shadow-lg"
        >
          <X size={20} />
        </button>

        <div className="w-full bg-surface border border-surfaceHighlight rounded-2xl p-2 sm:p-3 shadow-2xl flex items-center justify-center">
          <img
            src={image.src}
            alt={image.alt}
            referrerPolicy="no-referrer"
            className="max-h-[75vh] w-auto max-w-full rounded-xl object-contain"
          />
        </div>

        <p className="text-sm font-medium text-textMain text-center px-3 line-clamp-2">
          {image.alt}
        </p>
      </div>
    </div>,
    document.body
  );
};
