// 界面上用的时间说法。纯函数，floor.ts 和测试都用它。

/** 距今多久：刚刚 / N 分钟前 / N 小时前 / N 天前；时间未知返回「时间未知」。 */
export function ago(at: number, now: number): string {
  if (!Number.isFinite(at) || at <= 0) return '时间未知'
  const seconds = Math.max(0, Math.round((now - at) / 1000))
  if (seconds < 45) return '刚刚'
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return `${minutes} 分钟前`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} 小时前`
  return `${Math.floor(hours / 24)} 天前`
}

/** 持续了多久：N 分钟 / N 小时 M 分 / N 天 N 小时。 */
export function duration(from: number, now: number): string {
  if (!Number.isFinite(from) || from <= 0) return '时间未知'
  const minutes = Math.max(0, Math.round((now - from) / 60_000))
  if (minutes < 60) return `${minutes} 分钟`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} 小时 ${minutes % 60} 分`
  return `${Math.floor(hours / 24)} 天 ${hours % 24} 小时`
}

/** 本地时间 HH:MM:SS。 */
export function clock(at: number): string {
  const date = new Date(at)
  const two = (n: number): string => String(n).padStart(2, '0')
  return `${two(date.getHours())}:${two(date.getMinutes())}:${two(date.getSeconds())}`
}
