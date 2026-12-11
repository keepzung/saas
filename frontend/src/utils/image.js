/**
 * 素材缩略图工具：按 URL 命名约定推导缩略图地址（后端上传时生成 xxx_thumb.webp，
 * 体积约为原图 5%）。老图无缩略图 404 时，模板里 @error="$event.target.src = img.url"
 * 直接回退原图，无需数据库字段。
 */

// /uploads/materials/7/abc.jpg → /uploads/materials/7/abc_thumb.webp
export function thumbUrl(url) {
  if (!url || !/\.(jpe?g|png|webp)$/i.test(url)) return url;
  return url.replace(/\.[^.]+$/, '') + '_thumb.webp';
}
