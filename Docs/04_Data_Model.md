# 04 · 数据模型

## 1. 概览

| 集合 | 用途 | 状态 |
| --- | --- | --- |
| `users` | 用户资料 | 已实现 |
| `footprints` | 足迹，照片内嵌其中 | 已实现 |
| `trips` | 旅行 | 规划中（P1） |
| `likes` / `comments` / `collections` | 点赞、评论、收藏 | 规划中（P1） |

没有单独的 `photos`、`provinces`、`cities`、`province_visits`、`city_visits` 集合，理由见第 4 节。

## 2. users

`_id` 为用户的微信 `OPENID`，由云函数从调用上下文中取得。

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `_id` | string | 用户标识 |
| `nickname` | string | 昵称，1–16 个字 |
| `avatarUrl` | string | 头像的云存储文件 ID，未设置时为空字符串 |
| `bio` | string | 简介，最多 60 个字 |
| `createdAt` | number | 创建时间戳（毫秒） |
| `updatedAt` | number | 更新时间戳（毫秒） |

## 3. footprints

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `_id` | string | 足迹 ID |
| `ownerId` | string | 所属用户的 `OPENID`，由服务端写入 |
| `name` | string | 地点名称，最多 40 个字 |
| `category` | string | 分类：`scenic` `nature` `food` `restaurant` `hotel` `mall` `fun` `other` |
| `location` | object | 见下表 |
| `visitedAt` | string | 到访日期，格式 `YYYY-MM-DD`，不晚于当天 |
| `description` | string | 文字描述，最多 1000 个字 |
| `tags` | string[] | 标签，最多 8 个，每个最多 12 个字 |
| `rating` | number | 评分 1–5，`0` 表示未评分 |
| `photos` | object[] | 照片数组，最多 9 张：`{ fileId, width?, height? }` |
| `isPublic` | boolean | 是否公开，默认 `false` |
| `createdAt` | number | 创建时间戳（毫秒） |
| `updatedAt` | number | 更新时间戳（毫秒） |

`location` 的结构：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `lng`、`lat` | number | 经纬度，GCJ-02 坐标系 |
| `provinceCode` | number | 省级行政区划代码 |
| `provinceName` | string | 省份名称 |
| `cityCode` | number | 城市代码；直辖市与港澳取省级代码 |
| `cityName` | string | 城市名称 |
| `districtName` | string | 区县名称，可选 |
| `address` | string | 详细地址，可选 |

照片文件在云存储中的路径为 `footprints/<OPENID>/<时间戳>-<随机串>.<扩展名>`；头像的路径为 `avatars/<OPENID>/...`。

## 4. 派生数据

**省份与城市的点亮状态不落库。** `map` 云函数每次读取调用者的全部足迹，在内存中聚合：

```
provinces[provinceCode] = { count, rich }
cities[cityCode]        = { count, rich }
```

`count` 是足迹数量，`rich` 是其中带有照片或文字描述的足迹数量。区域状态由 `regionState` 得出：`count` 为 0 是未探索，否则 `rich` 大于 0 为“有详细记录”，小于等于 0 为“已到访”。

这样做的原因：点亮状态与足迹必须严格一致。如果单独存储，删除足迹、取消补充描述等操作都要同步更新，容易出现地图已点亮但查不到记录的情况。读取超过 1000 条足迹时分页读取。

**照片不单独建集合。** 照片与足迹同生共灭，内嵌存储可以保证一致性；读取链接时按足迹授权。

## 5. 行政区划代码

- 使用国家标准的行政区划代码（adcode），不只依赖中文名称。
- 省级代码：后四位为 0，共 34 个。
- 城市代码：后两位为 0。输入区县级代码时自动归一到地级。
- 直辖市（北京、天津、上海、重庆）与港澳的下辖区县归并为省级代码，使“城市”在直觉上与统计口径一致。

相关函数在 `shared/region.ts`：`normalizeProvinceCode`、`normalizeCityCode`、`provinceOfCity`、`isMunicipality`。

## 6. 校验规则

小程序端与云函数端使用同一份校验代码（`shared/validate.ts`），但只有服务端的校验具有安全意义。

- 地点名称必填。
- 经纬度必须在中国范围的合理区间内。
- 省份与城市代码必须合法，且城市必须属于该省份。
- 分类必须在枚举内。
- 到访日期必须是合法日期，且不晚于今天（按 UTC+8 计算）。
- 照片的文件 ID 必须以 `cloud://` 开头，且位于该用户自己的上传目录下。

## 7. 一致性

- **删除**：先删除数据库记录，再删除云存储中的照片文件。即使后一步失败，也只会留下无主的文件，不会留下指向不存在文件的记录。
- **修改**：先更新数据库记录，再删除被移除的照片文件。
- **取消公开**：更新记录的 `isPublic` 之后，后续的照片链接请求立即被拒绝。

## 8. 索引建议

真实环境中建议为以下字段建立索引（尚未在云开发控制台配置）：

- `footprints`：`ownerId` + `visitedAt`（倒序），用于列表与地图聚合。
