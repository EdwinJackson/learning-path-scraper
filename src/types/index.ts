export interface RoadmapResource {
  _id: string;
  title: string;
  url: string;
  type: string;
}

export interface RoadmapPaidResource {
  _id: string;
  title: string;
  url: string;
  type: string;
}

export interface RoadmapApiNode {
  id: string;
  type: string;
  data: {
    label: string;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

export interface RoadmapApiResponse {
  _id: string;
  nodes: RoadmapApiNode[];
  [key: string]: unknown;
}
