export type MapCoordinates = {
  x: number;
  y: number;
};

/**
 * Marker anchors for World_map_with_points.svg.
 *
 * Coordinates are mapped from world_map_country_coordinates_recalibrated.csv. Its
 * pixel_x_660 / pixel_y_320 columns use this exact 660 × 320 SVG artwork;
 * the values below are converted to percentage positions for the responsive
 * dashboard. Keep the ISO comments so adding a country is a simple alias
 * lookup rather than another manual coordinate adjustment.
 */
export const regionMapCoordinates: Record<string, MapCoordinates> = {
  "美国": { x: 15.92, y: 36.09 }, // US
  "加拿大": { x: 17.41, y: 20.63 }, // CA
  "墨西哥": { x: 14.42, y: 47.44 }, // MX
  "巴西": { x: 27.86, y: 70.09 }, // BR
  "阿根廷": { x: 24.88, y: 83.5 }, // AR
  "智利": { x: 22.88, y: 81.44 }, // CL
  "英国": { x: 45.77, y: 24.75 }, // GB
  "法国": { x: 46.77, y: 31.97 }, // FR
  "德国": { x: 49.26, y: 27.84 }, // DE
  "荷兰": { x: 48.26, y: 25.78 }, // NL
  "瑞士": { x: 48.76, y: 30.94 }, // CH
  "意大利": { x: 50.74, y: 35.06 }, // IT
  "西班牙": { x: 45.27, y: 36.09 }, // ES
  "俄罗斯": { x: 77.12, y: 20.63 }, // RU
  "土耳其": { x: 57.21, y: 36.09 }, // TR
  "阿联酋": { x: 62.18, y: 45.37 }, // AE
  "以色列": { x: 57.21, y: 42.28 }, // IL
  "南非": { x: 52.74, y: 81.44 }, // ZA
  "印度": { x: 70.15, y: 50.5 }, // IN
  "泰国": { x: 77.61, y: 53.59 }, // TH
  "越南": { x: 79.11, y: 51.53 }, // VN
  "新加坡": { x: 78.61, y: 62.87 }, // SG
  "马来西亚": { x: 81.59, y: 60.81 }, // MY
  "印度尼西亚": { x: 83.58, y: 65.97 }, // ID
  "中国大陆": { x: 79.11, y: 39.19 }, // CN
  "香港": { x: 83.58, y: 47.44 }, // HK
  "澳门": { x: 83.09, y: 51.53 }, // MO
  "台湾": { x: 84.58, y: 48.47 }, // TW
  "日本": { x: 87.56, y: 33 }, // JP
  "韩国": { x: 85.58, y: 35.06 }, // KR
  "菲律宾": { x: 85.08, y: 53.59 }, // PH
  "澳大利亚": { x: 87.06, y: 80.41 }, // AU
  "新西兰": { x: 99, y: 87.62 }, // NZ
};
