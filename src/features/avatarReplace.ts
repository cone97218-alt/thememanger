import { getMainDoc, getMainWin } from '../bridge/host';
import { getCurrentCharacter, getPowerUser, getRequestHeaders } from '../bridge/st-api';

/**
 * 替换「原图」相关能力。
 *
 * 之前这里是直接去点酒馆原生的隐藏上传入口，依赖原生角色编辑器/人设面板的表单状态，
 * 而且原生换头像时弹出的裁剪确认框（z-index 29999）会被本插件头像弹窗的遮罩
 * （z-index 2147483000）整个盖住，导致用户选完图片后看起来「毫无反应」。
 * 因此这里改用酒馆自己的头像接口，直接把文件写到角色卡/人设头像上，不再经过原生 UI。
 */

function buildUploadHeaders(): Record<string, string> {
  const headers = getRequestHeaders();
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === 'content-type') delete headers[key];
  }
  return headers;
}

async function postAvatarFile(url: string, form: FormData): Promise<void> {
  const res = await getMainWin().fetch(url, {
    method: 'POST',
    headers: buildUploadHeaders(),
    body: form,
    cache: 'no-cache',
  });
  if (!res.ok) {
    let detail = '';
    try {
      detail = (await res.text()).trim();
    } catch (_) {
      /* ignore */
    }
    throw new Error(detail || `HTTP ${res.status}`);
  }
}

async function reloadUrl(url: string): Promise<void> {
  try {
    await getMainWin().fetch(url, { method: 'GET', cache: 'reload' });
  } catch (_) {
    /* 仅用于刷新缓存，失败不阻断主流程 */
  }
}

/** 重新赋值匹配的 img，强制浏览器用刚刷新过的缓存重新绘制头像 */
function repaintAvatarImages(prefixes: string[]): void {
  const doc = getMainDoc();
  const images = Array.from(doc.querySelectorAll('img'));
  for (const img of images) {
    const src = img.getAttribute('src') || '';
    if (!src || !prefixes.some((prefix) => src.startsWith(prefix))) continue;
    img.setAttribute('src', '');
    img.setAttribute('src', src);
  }
}

/** 解析当前用户人设的头像文件名（对应 User Avatars 目录下的文件名） */
export function resolveCurrentUserAvatarId(): string {
  const doc = getMainDoc();

  const selectedPersona = doc.querySelector<HTMLElement>(
    '#user_avatar_block .avatar-container.selected',
  );
  const panelId = selectedPersona?.getAttribute('data-avatar-id');
  if (panelId) return panelId;

  const chatUserImg = doc.querySelector<HTMLImageElement>('#chat .mes[is_user="true"] .avatar img');
  const chatSrc = chatUserImg?.getAttribute('src') || '';
  const match = chatSrc.match(/User Avatars\/([^/?#]+)/i);
  if (match) {
    try {
      return decodeURIComponent(match[1]);
    } catch (_) {
      return match[1];
    }
  }

  const pu = getPowerUser();
  const defaultPersona = typeof pu?.default_persona === 'string' ? pu.default_persona : '';
  return defaultPersona;
}

/** 把上传的文件写成当前角色的角色卡头像（只改头像，不动角色卡其它字段） */
export async function uploadCharacterAvatar(file: File): Promise<string> {
  const character = getCurrentCharacter();
  const avatar = character?.avatar || '';
  if (!avatar) throw new Error('请先进入一个角色聊天');

  const form = new FormData();
  form.append('avatar', file, file.name || 'avatar.png');
  form.append('avatar_url', avatar);

  await postAvatarFile('/api/characters/edit-avatar', form);

  const thumbnail = `/thumbnail?type=avatar&file=${encodeURIComponent(avatar)}`;
  await reloadUrl(thumbnail);
  await reloadUrl(`/characters/${encodeURIComponent(avatar)}`);
  repaintAvatarImages([thumbnail, `/characters/${encodeURIComponent(avatar)}`]);

  return avatar;
}

/** 把上传的文件写成当前用户人设的头像 */
export async function uploadUserAvatar(file: File): Promise<string> {
  const avatarId = resolveCurrentUserAvatarId();
  if (!avatarId) throw new Error('未找到当前用户人设头像');

  const form = new FormData();
  form.append('avatar', file, file.name || 'avatar.png');
  form.append('overwrite_name', avatarId);

  await postAvatarFile('/api/avatars/upload', form);

  const thumbnail = `/thumbnail?type=persona&file=${encodeURIComponent(avatarId)}`;
  const imageUrl = `/User Avatars/${encodeURIComponent(avatarId)}`;
  await reloadUrl(thumbnail);
  await reloadUrl(imageUrl);
  repaintAvatarImages([thumbnail, imageUrl]);

  return avatarId;
}
