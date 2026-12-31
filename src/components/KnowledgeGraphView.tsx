import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as d3 from 'd3';
import {
  ExternalLink,
  FileText,
  GitBranch,
  Maximize2,
  Search,
  Sparkles,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { GraphEdge, Paper, TopicFolder } from '../types/scholar';
import {
  buildGoogleScholarUrl,
  buildResearchGateUrl,
  buildSimilarityEdges,
  computeEgoSubgraph,
  formatAuthorsShort,
  getTagColorMap,
} from '../utils/academicUtils';

interface KnowledgeGraphViewProps {
  papers: Paper[];
  folders: TopicFolder[];
  edges: GraphEdge[];
  isDark: boolean;
  focusPaperId: string | null;
  onFocusPaperChange: (paperId: string | null) => void;
  onOpenPaperInReader: (paperId: string) => void;
  onOpenCrawl: (paperId: string) => void;
  onSummarizePaper: (paper: Paper) => Promise<void>;
  summarizingId: string | null;
}

interface SimNode extends d3.SimulationNodeDatum {
  id: string;
  paper: Paper;
  radius: number;
  color: string;
  folderName: string;
  distance: number;
  isFocus: boolean;
}

interface SimLink extends d3.SimulationLinkDatum<SimNode> {
  id: string;
  type: 'citation' | 'similarity';
  weight: number;
  label?: string;
}

export const KnowledgeGraphView: React.FC<KnowledgeGraphViewProps> = ({
  papers,
  folders,
  edges,
  isDark,
  focusPaperId,
  onFocusPaperChange,
  onOpenPaperInReader,
  onOpenCrawl,
  onSummarizePaper,
  summarizingId,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const zoomBehaviorRef = useRef<d3.ZoomBehavior<SVGSVGElement, unknown> | null>(null);

  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [searchText, setSearchText] = useState('');
  const [colorMode, setColorMode] = useState<'folder' | 'tag'>('folder');
  const [topicFilter, setTopicFilter] = useState<string>('all');
  const [tagFilter, setTagFilter] = useState<string>('all');
  const [minYear, setMinYear] = useState<number>(2000);
  const [maxHops, setMaxHops] = useState<number>(1);
  const [showSimilarity, setShowSimilarity] = useState<boolean>(true);
  const [showLabels, setShowLabels] = useState<boolean>(true);

  const effectiveFocusId = useMemo(() => {
    if (focusPaperId && papers.some((p) => p.id === focusPaperId)) return focusPaperId;
    return papers[0]?.id || null;
  }, [focusPaperId, papers]);

  useEffect(() => {
    if (effectiveFocusId && effectiveFocusId !== focusPaperId) {
      onFocusPaperChange(effectiveFocusId);
    }
  }, [effectiveFocusId, focusPaperId, onFocusPaperChange]);

  const sortedPapersForPicker = useMemo(
    () => [...papers].sort((a, b) => a.title.localeCompare(b.title)),
    [papers]
  );

  const folderMap = useMemo(() => new Map(folders.map((f) => [f.id, f])), [folders]);

  const allTags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const p of papers) {
      for (const t of p.tags) {
        counts.set(t, (counts.get(t) || 0) + 1);
      }
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([tag]) => tag);
  }, [papers]);

  const tagColorMap = useMemo(() => getTagColorMap(allTags), [allTags]);

  const yearBounds = useMemo(() => {
    if (papers.length === 0) return { min: 2010, max: 2026 };
    const years = papers.map((p) => p.year).filter(Boolean);
    return {
      min: Math.min(...years),
      max: Math.max(...years),
    };
  }, [papers]);

  useEffect(() => {
    setMinYear(yearBounds.min);
  }, [yearBounds.min]);

  const mergedCandidateEdges = useMemo(() => {
    const stored = edges.filter((e) => showSimilarity || e.type === 'citation');
    if (!showSimilarity) return stored;
    const computedSim = buildSimilarityEdges(papers, edges);
    const seen = new Set(stored.map((e) => [e.source, e.target].sort().join('::')));
    const merged = [...stored];
    for (const s of computedSim) {
      const key = [s.source, s.target].sort().join('::');
      if (!seen.has(key)) {
        seen.add(key);
        merged.push(s);
      }
    }
    return merged;
  }, [papers, edges, showSimilarity]);

  const egoSubgraph = useMemo(
    () => computeEgoSubgraph(effectiveFocusId, papers, mergedCandidateEdges, maxHops, showSimilarity),
    [effectiveFocusId, papers, mergedCandidateEdges, maxHops, showSimilarity]
  );

  const filteredPapers = useMemo(() => {
    return egoSubgraph.nodes.filter((p) => {
      if (p.id === effectiveFocusId) return true;
      if (topicFilter !== 'all' && p.folderId !== topicFilter) return false;
      if (tagFilter !== 'all' && !p.tags.includes(tagFilter)) return false;
      if (p.year < minYear) return false;
      return true;
    });
  }, [egoSubgraph.nodes, effectiveFocusId, topicFilter, tagFilter, minYear]);

  const allGraphEdges = useMemo(() => {
    const validIds = new Set(filteredPapers.map((p) => p.id));
    return egoSubgraph.edges.filter((e) => validIds.has(e.source) && validIds.has(e.target));
  }, [egoSubgraph.edges, filteredPapers]);

  const selectedPaper = useMemo(
    () => papers.find((p) => p.id === selectedNodeId) || null,
    [papers, selectedNodeId]
  );

  const selectedDistance = selectedNodeId ? egoSubgraph.distances.get(selectedNodeId) : undefined;
  const focusPaper = useMemo(
    () => papers.find((p) => p.id === effectiveFocusId) || null,
    [papers, effectiveFocusId]
  );

  const selectedConnections = useMemo(() => {
    if (!selectedNodeId) return { cites: [] as Paper[], citedBy: [] as Paper[] };
    const byId = new Map(papers.map((p) => [p.id, p]));
    const cites: Paper[] = [];
    const citedBy: Paper[] = [];
    for (const e of edges) {
      if (e.type !== 'citation') continue;
      if (e.source === selectedNodeId && byId.get(e.target)) cites.push(byId.get(e.target)!);
      if (e.target === selectedNodeId && byId.get(e.source)) citedBy.push(byId.get(e.source)!);
    }
    return { cites, citedBy };
  }, [selectedNodeId, edges, papers]);

  useEffect(() => {
    const container = containerRef.current;
    const svgEl = svgRef.current;
    if (!container || !svgEl) return;

    const width = Math.max(container.clientWidth, 400);
    const height = Math.max(container.clientHeight, 360);

    const svg = d3.select(svgEl);
    svg.selectAll('*').remove();

    const maxCitations = Math.max(
      10,
      ...filteredPapers.map((p) => Math.log10(p.citationCount + 10))
    );
    const radiusScale = d3.scaleLinear().domain([1, maxCitations]).range([17, 30]);

    const nodes: SimNode[] = filteredPapers.map((paper) => {
      const folder = folderMap.get(paper.folderId);
      const primaryTag = paper.tags[0];
      const tagColor =
        tagFilter !== 'all' && paper.tags.includes(tagFilter)
          ? tagColorMap.get(tagFilter) || '#64748b'
          : primaryTag
          ? tagColorMap.get(primaryTag) || '#64748b'
          : '#64748b';
      const isFocus = paper.id === effectiveFocusId;
      return {
        id: paper.id,
        paper,
        radius: isFocus
          ? Math.max(26, radiusScale(Math.log10(paper.citationCount + 10)) + 4)
          : radiusScale(Math.log10(paper.citationCount + 10)),
        color: colorMode === 'tag' ? tagColor : folder?.color || '#64748b',
        folderName: folder?.name || 'Unfiled',
        distance: egoSubgraph.distances.get(paper.id) ?? 0,
        isFocus,
      };
    });

    const nodeById = new Map(nodes.map((n) => [n.id, n]));
    const links: SimLink[] = allGraphEdges
      .filter((e) => nodeById.has(e.source) && nodeById.has(e.target))
      .map((e) => ({
        id: e.id,
        source: e.source,
        target: e.target,
        type: e.type,
        weight: e.weight,
        label: e.label,
      }));

    const defs = svg.append('defs');
    defs
      .append('marker')
      .attr('id', 'citation-arrow')
      .attr('viewBox', '0 -5 10 10')
      .attr('refX', 26)
      .attr('refY', 0)
      .attr('markerWidth', 6)
      .attr('markerHeight', 6)
      .attr('orient', 'auto')
      .append('path')
      .attr('d', 'M0,-5L10,0L0,5')
      .attr('fill', isDark ? '#64748b' : '#94a3b8');

    const rootG = svg.append('g');

    const zoom = d3
      .zoom<SVGSVGElement, unknown>()
      .scaleExtent([0.3, 3.5])
      .on('zoom', (event) => {
        rootG.attr('transform', event.transform);
      });
    zoomBehaviorRef.current = zoom;
    svg.call(zoom);

    const simulation = d3
      .forceSimulation<SimNode>(nodes)
      .force(
        'link',
        d3
          .forceLink<SimNode, SimLink>(links)
          .id((d) => d.id)
          .distance((d) => (d.type === 'citation' ? 165 : 195))
          .strength((d) => (d.type === 'citation' ? 0.5 : 0.14))
      )
      .force('charge', d3.forceManyBody().strength(-720))
      .force('center', d3.forceCenter(width / 2, height / 2 - 12))
      .force(
        'collision',
        d3.forceCollide<SimNode>().radius((d) => d.radius + 54)
      )
      .force('x', d3.forceX(width / 2).strength(0.05))
      .force('y', d3.forceY(height / 2 - 12).strength(0.06));

    const linkSelection = rootG
      .append('g')
      .selectAll('line')
      .data(links)
      .join('line')
      .attr('stroke', (d) =>
        d.type === 'citation'
          ? isDark
            ? '#475569'
            : '#94a3b8'
          : isDark
          ? '#334155'
          : '#cbd5e1'
      )
      .attr('stroke-width', (d) => (d.type === 'citation' ? 1.6 : 1.15))
      .attr('stroke-dasharray', (d) => (d.type === 'similarity' ? '5 4' : null))
      .attr('stroke-opacity', (d) => (d.type === 'citation' ? 0.85 : 0.65))
      .attr('marker-end', (d) => (d.type === 'citation' ? 'url(#citation-arrow)' : null));

    const queryLower = searchText.trim().toLowerCase();

    const nodeGroup = rootG
      .append('g')
      .selectAll<SVGGElement, SimNode>('g')
      .data(nodes)
      .join('g')
      .attr('cursor', 'pointer')
      .on('click', (_event, d) => {
        setSelectedNodeId(d.id);
      })
      .call(
        d3
          .drag<SVGGElement, SimNode>()
          .on('start', (event, d) => {
            if (!event.active) simulation.alphaTarget(0.3).restart();
            d.fx = d.x;
            d.fy = d.y;
          })
          .on('drag', (event, d) => {
            d.fx = event.x;
            d.fy = event.y;
          })
          .on('end', (event, d) => {
            if (!event.active) simulation.alphaTarget(0);
            d.fx = null;
            d.fy = null;
          })
      );

    // Outer halo ring on the selected focus paper
    nodeGroup
      .filter((d) => d.isFocus)
      .append('circle')
      .attr('r', (d) => d.radius + 8)
      .attr('fill', 'none')
      .attr('stroke', '#2563eb')
      .attr('stroke-width', 2)
      .attr('stroke-dasharray', '4 3')
      .attr('pointer-events', 'none');

    nodeGroup
      .append('circle')
      .attr('r', (d) => d.radius)
      .attr('fill', (d) => d.color)
      .attr('fill-opacity', (d) => {
        if (!queryLower) return d.isFocus ? 1 : 0.9;
        const match =
          d.paper.title.toLowerCase().includes(queryLower) ||
          d.paper.authors.some((a) => a.name.toLowerCase().includes(queryLower));
        return match ? 1 : 0.22;
      })
      .attr('stroke', (d) => {
        if (d.id === selectedNodeId) return isDark ? '#f8fafc' : '#0f172a';
        if (d.isFocus) return '#2563eb';
        if (
          queryLower &&
          (d.paper.title.toLowerCase().includes(queryLower) ||
            d.paper.authors.some((a) => a.name.toLowerCase().includes(queryLower)))
        ) {
          return '#f59e0b';
        }
        return isDark ? '#0e1117' : '#ffffff';
      })
      .attr('stroke-width', (d) => (d.id === selectedNodeId ? 3 : d.isFocus ? 2.5 : 2));

    if (showLabels) {
      nodeGroup
        .append('text')
        .text((d) => {
          const shortTitle = d.paper.title.split(':')[0];
          return shortTitle.length > 26 ? `${shortTitle.slice(0, 24)}…` : shortTitle;
        })
        .attr('text-anchor', 'middle')
        .attr('dy', (d) => d.radius + 15)
        .attr('font-size', '11px')
        .attr('font-weight', 500)
        .attr('paint-order', 'stroke')
        .attr('stroke', isDark ? '#0e1117' : '#f7f8fa')
        .attr('stroke-width', 3.5)
        .attr('stroke-linejoin', 'round')
        .attr('fill', isDark ? '#e2e8f0' : '#1e293b')
        .attr('opacity', (d) => {
          if (!queryLower) return 0.96;
          const match =
            d.paper.title.toLowerCase().includes(queryLower) ||
            d.paper.authors.some((a) => a.name.toLowerCase().includes(queryLower));
          return match ? 1 : 0.2;
        });

      nodeGroup
        .append('text')
        .text((d) => String(d.paper.year))
        .attr('text-anchor', 'middle')
        .attr('dy', 3.5)
        .attr('font-size', '9.5px')
        .attr('font-weight', 500)
        .attr('font-family', 'IBM Plex Mono, monospace')
        .attr('fill', '#ffffff')
        .attr('pointer-events', 'none');
    }

    simulation.on('tick', () => {
      linkSelection
        .attr('x1', (d) => (d.source as SimNode).x ?? 0)
        .attr('y1', (d) => (d.source as SimNode).y ?? 0)
        .attr('x2', (d) => (d.target as SimNode).x ?? 0)
        .attr('y2', (d) => (d.target as SimNode).y ?? 0);

      nodeGroup.attr('transform', (d) => `translate(${d.x ?? 0},${d.y ?? 0})`);
    });

    // Click empty canvas to clear selection
    svg.on('click', (event) => {
      if (event.target === svgEl) {
        setSelectedNodeId(null);
      }
    });

    return () => {
      simulation.stop();
    };
  }, [
    filteredPapers,
    allGraphEdges,
    egoSubgraph.distances,
    effectiveFocusId,
    folderMap,
    colorMode,
    tagColorMap,
    tagFilter,
    isDark,
    selectedNodeId,
    searchText,
    showLabels,
  ]);

  const handleZoom = (factor: number) => {
    if (!svgRef.current || !zoomBehaviorRef.current) return;
    d3.select(svgRef.current).transition().duration(180).call(zoomBehaviorRef.current.scaleBy, factor);
  };

  const handleResetView = () => {
    if (!svgRef.current || !zoomBehaviorRef.current) return;
    d3.select(svgRef.current)
      .transition()
      .duration(220)
      .call(zoomBehaviorRef.current.transform, d3.zoomIdentity);
  };

  const citationEdgeCount = allGraphEdges.filter((e) => e.type === 'citation').length;
  const similarityEdgeCount = allGraphEdges.filter((e) => e.type === 'similarity').length;

  return (
    <div className="h-full flex flex-col overflow-hidden bg-[#f7f8fa] dark:bg-[#0e1117]">
      {/* Graph Filter Toolbar */}
      <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131822] flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-400">
            <span className="font-medium text-slate-700 dark:text-slate-300">Focus</span>
            <select
              value={effectiveFocusId || ''}
              onChange={(e) => {
                const next = e.target.value || null;
                onFocusPaperChange(next);
                setSelectedNodeId(next);
              }}
              aria-label="Focus paper for ego graph"
              disabled={sortedPapersForPicker.length === 0}
              className="max-w-[220px] truncate px-2 py-1.5 text-xs rounded border border-blue-200 dark:border-blue-800 bg-blue-50/60 dark:bg-blue-950/40 text-slate-900 dark:text-slate-100 outline-none focus:border-blue-500"
            >
              {sortedPapersForPicker.length === 0 ? (
                <option value="">No papers yet</option>
              ) : (
                sortedPapersForPicker.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title.length > 52 ? `${p.title.slice(0, 50)}…` : p.title} ({p.year})
                  </option>
                ))
              )}
            </select>
          </label>

          <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-400">
            <span>Max hops (n)</span>
            <select
              value={maxHops}
              onChange={(e) => setMaxHops(Number(e.target.value))}
              aria-label="Maximum hops from focus paper"
              className="px-1.5 py-1.5 text-xs font-mono rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-300 outline-none"
            >
              {[1, 2, 3, 4, 5, 6].map((hop) => (
                <option key={hop} value={hop}>
                  {hop} {hop === 1 ? 'hop' : 'hops'}
                </option>
              ))}
            </select>
          </label>

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              aria-label="Highlight graph node"
              placeholder="Highlight paper or author…"
              className="w-44 pl-8 pr-2.5 py-1.5 text-xs rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 outline-none focus:border-blue-500"
            />
          </div>

          <div
            role="group"
            aria-label="Color nodes by"
            className="inline-flex items-center rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-0.5 text-xs"
          >
            <span className="px-1.5 text-[11px] text-slate-500 dark:text-slate-400">Color</span>
            <button
              type="button"
              onClick={() => {
                setColorMode('folder');
                setTagFilter('all');
              }}
              aria-pressed={colorMode === 'folder'}
              className={`px-2 py-1 rounded-sm font-medium transition-colors ${
                colorMode === 'folder'
                  ? 'bg-white dark:bg-slate-800 text-slate-950 dark:text-slate-50 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              Folder
            </button>
            <button
              type="button"
              onClick={() => {
                setColorMode('tag');
                setTopicFilter('all');
              }}
              aria-pressed={colorMode === 'tag'}
              className={`px-2 py-1 rounded-sm font-medium transition-colors ${
                colorMode === 'tag'
                  ? 'bg-white dark:bg-slate-800 text-slate-950 dark:text-slate-50 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              Tag
            </button>
          </div>

          {colorMode === 'folder' ? (
            <select
              value={topicFilter}
              onChange={(e) => setTopicFilter(e.target.value)}
              aria-label="Filter graph by topic folder"
              className="px-2 py-1.5 text-xs rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-300 outline-none"
            >
              <option value="all">All topics ({papers.length})</option>
              {folders.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
          ) : (
            <select
              value={tagFilter}
              onChange={(e) => setTagFilter(e.target.value)}
              aria-label="Filter graph by tag"
              className="px-2 py-1.5 text-xs rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-300 outline-none"
            >
              <option value="all">All tags ({allTags.length})</option>
              {allTags.map((tag) => (
                <option key={tag} value={tag}>
                  {tag}
                </option>
              ))}
            </select>
          )}

          <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-400">
            <span>From</span>
            <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100">{minYear}</span>
            <input
              type="range"
              min={yearBounds.min}
              max={yearBounds.max}
              value={minYear}
              onChange={(e) => setMinYear(Number(e.target.value))}
              aria-label="Minimum publication year"
              className="w-20 accent-blue-600"
            />
          </label>

          <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-400 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={showSimilarity}
              onChange={(e) => setShowSimilarity(e.target.checked)}
              className="rounded border-slate-300 text-blue-600"
            />
            Topic similarity edges
          </label>

          <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-400 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={showLabels}
              onChange={(e) => setShowLabels(e.target.checked)}
              className="rounded border-slate-300 text-blue-600"
            />
            Labels
          </label>
        </div>

        <div className="flex items-center gap-3 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
          <span>
            {filteredPapers.length} nodes · {citationEdgeCount} citations · {similarityEdgeCount} similarity
          </span>
          <div className="flex items-center gap-1 border-l border-slate-200 dark:border-slate-700 pl-3">
            <button
              type="button"
              onClick={() => handleZoom(1.25)}
              aria-label="Zoom in graph"
              className="p-1.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => handleZoom(0.8)}
              aria-label="Zoom out graph"
              className="p-1.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={handleResetView}
              aria-label="Reset graph view"
              className="p-1.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300"
            >
              <Maximize2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Main Graph Canvas + Right Inspector Drawer */}
      <div className="flex-1 relative flex overflow-hidden">
        <div ref={containerRef} className="flex-1 h-full relative overflow-hidden" data-testid="knowledge-graph-canvas">
          <svg
            ref={svgRef}
            role="img"
            aria-label="Interactive ego-network citation and topic knowledge graph"
            className="w-full h-full block"
          />

          {papers.length === 0 && (
            <div className="absolute inset-0 flex items-center justify-center p-6 pointer-events-none">
              <div className="max-w-sm text-center p-6 rounded-lg border border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-[#131822]/95">
                <p className="font-scholar-serif text-base font-semibold text-slate-900 dark:text-slate-100">
                  No papers in your library yet
                </p>
                <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  Add a publication via Search or Import. The Knowledge Graph focuses on one selected paper and maps connected citations up to <strong className="font-mono">n</strong> hops away.
                </p>
              </div>
            </div>
          )}

          {focusPaper && filteredPapers.length === 1 && papers.length > 0 && (
            <div className="absolute top-4 left-1/2 -translate-x-1/2 px-3 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white/95 dark:bg-[#131822]/95 text-xs text-slate-600 dark:text-slate-300 shadow-xs pointer-events-none">
              No connected papers within <strong className="font-mono">{maxHops}</strong> {maxHops === 1 ? 'hop' : 'hops'} yet. Click the node and run <strong>Crawl References</strong> to expand.
            </div>
          )}

          {/* Interactive Legend */}
          <div className="absolute bottom-4 left-4 max-w-sm p-3 rounded-md border border-slate-200/90 dark:border-slate-800 bg-white/95 dark:bg-[#131822]/95 backdrop-blur-sm text-[11.5px] space-y-2 pointer-events-auto">
            <div className="flex items-center justify-between gap-4 text-slate-600 dark:text-slate-400">
              <div className="flex items-center gap-4">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-5 h-0.5 bg-slate-500 inline-block" />
                  Cites
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-5 border-t border-dashed border-slate-400 inline-block" />
                  Topic overlap
                </span>
              </div>
              {colorMode === 'tag' && tagFilter !== 'all' && (
                <button
                  type="button"
                  onClick={() => setTagFilter('all')}
                  className="text-[11px] font-medium text-blue-700 dark:text-blue-400 hover:underline"
                >
                  Clear
                </button>
              )}
              {colorMode === 'folder' && topicFilter !== 'all' && (
                <button
                  type="button"
                  onClick={() => setTopicFilter('all')}
                  className="text-[11px] font-medium text-blue-700 dark:text-blue-400 hover:underline"
                >
                  Clear
                </button>
              )}
            </div>
            {colorMode === 'folder' ? (
              <div className="flex flex-wrap gap-x-2.5 gap-y-1 text-slate-700 dark:text-slate-300">
                {folders
                  .filter((f) => papers.some((p) => p.folderId === f.id))
                  .map((f) => {
                    const isActive = topicFilter === f.id;
                    return (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setTopicFilter(isActive ? 'all' : f.id)}
                        className={`inline-flex items-center gap-1.5 rounded px-1 py-0.5 transition-opacity hover:opacity-100 ${
                          topicFilter !== 'all' && !isActive ? 'opacity-40' : 'opacity-100'
                        } ${isActive ? 'font-semibold underline underline-offset-2' : ''}`}
                      >
                        <span
                          className="w-2.5 h-2.5 rounded-full inline-block shrink-0"
                          style={{ backgroundColor: f.color }}
                        />
                        <span>{f.name}</span>
                      </button>
                    );
                  })}
              </div>
            ) : (
              <div className="flex flex-wrap gap-x-2.5 gap-y-1 max-h-28 overflow-y-auto text-slate-700 dark:text-slate-300">
                {allTags.slice(0, 16).map((tag) => {
                  const isActive = tagFilter === tag;
                  return (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => setTagFilter(isActive ? 'all' : tag)}
                      className={`inline-flex items-center gap-1.5 rounded px-1 py-0.5 transition-opacity hover:opacity-100 ${
                        tagFilter !== 'all' && !isActive ? 'opacity-40' : 'opacity-100'
                      } ${isActive ? 'font-semibold underline underline-offset-2' : ''}`}
                    >
                      <span
                        className="w-2.5 h-2.5 rounded-full inline-block shrink-0"
                        style={{ backgroundColor: tagColorMap.get(tag) || '#64748b' }}
                      />
                      <span>{tag}</span>
                    </button>
                  );
                })}
                {papers.some((p) => p.tags.length === 0) && (
                  <span className="inline-flex items-center gap-1.5 px-1 py-0.5 text-slate-500">
                    <span className="w-2.5 h-2.5 rounded-full inline-block bg-slate-500 shrink-0" />
                    Untagged
                  </span>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Right-Side Node Inspector Drawer */}
        {selectedPaper && (
          <aside
            aria-label="Selected paper inspector"
            className="w-[340px] sm:w-[370px] shrink-0 h-full border-l border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131822] flex flex-col overflow-hidden"
          >
            <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-[11px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    {folderMap.get(selectedPaper.folderId)?.name || 'Unfiled'}
                  </p>
                  {selectedDistance !== undefined && (
                    <span
                      className={`text-[10.5px] font-mono font-medium px-1.5 py-0.5 rounded ${
                        selectedDistance === 0
                          ? 'bg-blue-100 text-blue-800 dark:bg-blue-950/70 dark:text-blue-300'
                          : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                      }`}
                    >
                      {selectedDistance === 0 ? 'Focus (0 hops)' : `${selectedDistance} ${selectedDistance === 1 ? 'hop' : 'hops'} away`}
                    </span>
                  )}
                </div>
                <h2 className="mt-1 font-scholar-serif text-[16px] font-semibold leading-snug text-slate-950 dark:text-slate-50">
                  {selectedPaper.title}
                </h2>
                <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                  {formatAuthorsShort(selectedPaper.authors)} ·{' '}
                  <span className="font-mono tabular-nums">{selectedPaper.year}</span> ·{' '}
                  <span className="font-mono tabular-nums">
                    {selectedPaper.citationCount.toLocaleString()}
                  </span>{' '}
                  cit.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedNodeId(null)}
                aria-label="Close inspector drawer"
                className="p-1 rounded text-slate-400 hover:text-slate-800 dark:hover:text-slate-100 shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-5">
              {/* Actions */}
              <div className="space-y-2">
                {selectedPaper.id !== effectiveFocusId && (
                  <button
                    type="button"
                    onClick={() => onFocusPaperChange(selectedPaper.id)}
                    className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/50 transition-colors"
                  >
                    Focus Graph Here
                  </button>
                )}
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => onOpenCrawl(selectedPaper.id)}
                    className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-md text-xs font-medium bg-blue-700 text-white hover:bg-blue-800 transition-colors whitespace-nowrap"
                  >
                    <GitBranch className="w-3.5 h-3.5" />
                    Crawl References
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenPaperInReader(selectedPaper.id)}
                    className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-md text-xs font-medium border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
                  >
                    Open in Reader
                  </button>
                </div>
              </div>

              {/* AI Summary or Generate */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    {selectedPaper.summary ? 'AI Summary (TL;DR)' : 'Abstract'}
                  </h3>
                  {!selectedPaper.summary && (
                    <button
                      type="button"
                      disabled={summarizingId === selectedPaper.id}
                      onClick={() => onSummarizePaper(selectedPaper)}
                      className="inline-flex items-center gap-1 text-[11.5px] font-medium text-blue-700 dark:text-blue-400 hover:underline disabled:opacity-60"
                    >
                      <Sparkles className="w-3 h-3" />
                      {summarizingId === selectedPaper.id ? 'Scanning…' : 'Summarize'}
                    </button>
                  )}
                </div>
                <p className="font-scholar-serif text-[13.5px] leading-relaxed text-slate-700 dark:text-slate-300">
                  {selectedPaper.summary ? selectedPaper.summary.tldr : selectedPaper.abstract}
                </p>
              </div>

              {/* Tags */}
              {selectedPaper.tags.length > 0 && (
                <div className="space-y-1.5">
                  <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Tags
                  </h3>
                  <div className="flex flex-wrap gap-x-2.5 gap-y-1">
                    {selectedPaper.tags.map((tag) => (
                      <button
                        key={tag}
                        type="button"
                        onClick={() => {
                          setColorMode('tag');
                          setTopicFilter('all');
                          setTagFilter(tagFilter === tag ? 'all' : tag);
                        }}
                        className="inline-flex items-center gap-1.5 text-xs text-slate-700 dark:text-slate-300 hover:underline"
                      >
                        <span
                          className="w-2 h-2 rounded-full inline-block shrink-0"
                          style={{ backgroundColor: tagColorMap.get(tag) || '#64748b' }}
                        />
                        {tag}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* External links */}
              <div className="flex flex-wrap items-center gap-3 text-xs border-y border-slate-100 dark:border-slate-800 py-3">
                {(selectedPaper.localPdfId || selectedPaper.pdfUrl) && (
                  <a
                    href={selectedPaper.pdfUrl || '#'}
                    target={selectedPaper.pdfUrl ? '_blank' : undefined}
                    rel={selectedPaper.pdfUrl ? 'noopener noreferrer' : undefined}
                    onClick={(e) => {
                      if (!selectedPaper.pdfUrl) {
                        e.preventDefault();
                        onOpenPaperInReader(selectedPaper.id);
                      }
                    }}
                    className={`inline-flex items-center gap-1 font-medium hover:underline ${
                      selectedPaper.localPdfId
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    <FileText className="w-3.5 h-3.5" />
                    {selectedPaper.localPdfId ? 'PDF (Saved)' : 'PDF Link'}
                  </a>
                )}
                <a
                  href={buildGoogleScholarUrl(selectedPaper)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-400 hover:text-blue-700 dark:hover:text-blue-400"
                >
                  Google Scholar <ExternalLink className="w-3 h-3" />
                </a>
                <a
                  href={buildResearchGateUrl(selectedPaper)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-400 hover:text-blue-700 dark:hover:text-blue-400"
                >
                  ResearchGate <ExternalLink className="w-3 h-3" />
                </a>
              </div>

              {/* Citation Connections */}
              <div className="space-y-3">
                <div>
                  <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1.5">
                    Cites in Graph ({selectedConnections.cites.length})
                  </h3>
                  {selectedConnections.cites.length === 0 ? (
                    <p className="text-xs text-slate-500 dark:text-slate-500">
                      No outgoing edges yet. Use Crawl References to discover cited papers.
                    </p>
                  ) : (
                    <ul className="space-y-1.5">
                      {selectedConnections.cites.map((p) => (
                        <li key={p.id}>
                          <button
                            type="button"
                            onClick={() => setSelectedNodeId(p.id)}
                            className="text-left text-xs text-slate-700 dark:text-slate-300 hover:text-blue-700 dark:hover:text-blue-400 leading-snug"
                          >
                            {p.title} ({p.year})
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div>
                  <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1.5">
                    Cited By in Graph ({selectedConnections.citedBy.length})
                  </h3>
                  {selectedConnections.citedBy.length === 0 ? (
                    <p className="text-xs text-slate-500 dark:text-slate-500">
                      No incoming citation edges in this view.
                    </p>
                  ) : (
                    <ul className="space-y-1.5">
                      {selectedConnections.citedBy.map((p) => (
                        <li key={p.id}>
                          <button
                            type="button"
                            onClick={() => setSelectedNodeId(p.id)}
                            className="text-left text-xs text-slate-700 dark:text-slate-300 hover:text-blue-700 dark:hover:text-blue-400 leading-snug"
                          >
                            {p.title} ({p.year})
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            </div>
          </aside>
        )}
      </div>
    </div>
  );
};
