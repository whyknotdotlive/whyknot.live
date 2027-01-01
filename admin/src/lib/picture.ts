/** Any picture the browser can read, as a JPEG of the size the site shows: 960 wide, top part, 16 to 10. */
export const SHOWN = { width: 960, height: 600 }

/** The part of the original to keep: full width and the top, or the middle of a picture that is too wide. */
export function cropFor(width: number, height: number, want = SHOWN): { x: number; y: number; width: number; height: number } {
    const ratio = want.width / want.height
    if (width / height > ratio) {
        const kept = height * ratio
        return { x: (width - kept) / 2, y: 0, width: kept, height }
    }
    return { x: 0, y: 0, width, height: width / ratio }
}

export async function toJpeg(file: Blob): Promise<string> {
    const picture = await createImageBitmap(file)
    const canvas = document.createElement('canvas')
    canvas.width = SHOWN.width
    canvas.height = SHOWN.height
    const part = cropFor(picture.width, picture.height)
    const pen = canvas.getContext('2d')
    if (!pen) throw new Error('This browser cannot change pictures.')
    pen.fillStyle = 'white'
    pen.fillRect(0, 0, SHOWN.width, SHOWN.height)
    pen.drawImage(picture, part.x, part.y, part.width, part.height, 0, 0, SHOWN.width, SHOWN.height)
    picture.close()
    return canvas.toDataURL('image/jpeg', 0.82).split(',')[1] ?? ''
}
