using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using UnityEditor;
using UnityEngine;

public partial class ModuleExporter
{
	[Serializable]
	private class ModuleMaterialExport
	{
		public string id = "";
		public string name = "";
		public string color = "#ffffff";
		public string thumbnail = "";
		public string assetPath = "";
		[NonSerialized] public Material asset;
	}

	private List<ModuleMaterialExport> materialExports = new List<ModuleMaterialExport>();

	private bool EnsureMaterialOnlyModuleName()
	{
		if (!string.IsNullOrWhiteSpace(moduleName) || materialExports == null || materialExports.Count == 0
			|| itemGroups.Any(group => group?.items?.Count > 0)) return false;
		string projectName = Path.GetFileName(Path.GetDirectoryName(Application.dataPath));
		if (string.IsNullOrWhiteSpace(projectName)) return false;
		moduleName = projectName.Trim();
		return true;
	}
	private readonly HashSet<ModuleMaterialExport> selectedMaterials = new HashSet<ModuleMaterialExport>();
	private ModuleMaterialExport activeMaterial;
	private Vector2 materialGridScroll;
	private int lastMaterialSelectionIndex = -1;
	private string materialEditorMessage;

	private void LoadMaterialExports(List<ModuleMaterialExport> exported)
	{
		materialExports = exported ?? new List<ModuleMaterialExport>();
		selectedMaterials.Clear();
		activeMaterial = null;
		lastMaterialSelectionIndex = -1;
		foreach (var entry in materialExports)
		{
			if (!string.IsNullOrWhiteSpace(entry.assetPath))
				entry.asset = AssetDatabase.LoadAssetAtPath<Material>(entry.assetPath);
		}
	}

	private List<ModuleMaterialExport> BuildExportedMaterials()
	{
		materialExports ??= new List<ModuleMaterialExport>();
		var ids = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
		var result = new List<ModuleMaterialExport>();
		foreach (var entry in materialExports)
		{
			if (entry == null) throw new InvalidOperationException("A module material entry is missing.");
			string assetPath = entry.asset != null ? AssetDatabase.GetAssetPath(entry.asset) : "";
			string assetGuid = !string.IsNullOrEmpty(assetPath) ? AssetDatabase.AssetPathToGUID(assetPath) : "";
			string id = !string.IsNullOrEmpty(assetGuid) ? assetGuid : entry.id?.Trim();
			if (string.IsNullOrEmpty(id)) id = Guid.NewGuid().ToString("N");
			string name = !string.IsNullOrWhiteSpace(entry.name) ? entry.name.Trim() : entry.asset?.name?.Trim();
			if (string.IsNullOrEmpty(name) || name.Length > 80)
				throw new InvalidOperationException("Each exported material needs a name of at most 80 characters.");
			if (!System.Text.RegularExpressions.Regex.IsMatch(id, "^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$") || !ids.Add(id))
				throw new InvalidOperationException("Exported material IDs must be unique and contain only letters, numbers, dots, underscores, or dashes.");
			if (!ColorUtility.TryParseHtmlString(entry.color, out Color parsedColor))
				throw new InvalidOperationException("Material '" + name + "' needs a valid color.");
			entry.id = id;
			entry.name = name;
			entry.color = "#" + ColorUtility.ToHtmlStringRGB(parsedColor).ToLowerInvariant();
			entry.thumbnail = "Assets/Thumbnails/material-" + id + ".png";
			entry.assetPath = assetPath;
			result.Add(new ModuleMaterialExport { id = id, name = name, color = entry.color, thumbnail = entry.thumbnail, assetPath = assetPath });
		}
		return result;
	}

	private void GenerateMaterialExportThumbnails(string moduleFolder)
	{
		string thumbnailFolder = Path.Combine(moduleFolder, "Assets", "Thumbnails");
		Directory.CreateDirectory(thumbnailFolder);
		foreach (var entry in materialExports ?? new List<ModuleMaterialExport>())
		{
			if (entry == null || string.IsNullOrEmpty(entry.thumbnail)) continue;
			byte[] png = null;
			if (entry.asset != null)
			{
				try
				{
					Texture2D preview = AssetPreview.GetAssetPreview(entry.asset);
					if (preview != null) png = preview.EncodeToPNG();
				}
				catch (UnityException) { /* Unity previews are optional; use the saved color. */ }
			}
			if (png == null)
			{
				ColorUtility.TryParseHtmlString(entry.color, out Color color);
				var swatch = new Texture2D(128, 128, TextureFormat.RGBA32, false);
				try
				{
					var pixels = Enumerable.Repeat(color, 128 * 128).ToArray();
					swatch.SetPixels(pixels);
					swatch.Apply();
					png = swatch.EncodeToPNG();
				}
				finally { UnityEngine.Object.DestroyImmediate(swatch); }
			}
			File.WriteAllBytes(Path.Combine(thumbnailFolder, Path.GetFileName(entry.thumbnail)), png);
		}
	}

	private IEnumerable<string> GetMaterialExportAssetPaths()
	{
		return (materialExports ?? new List<ModuleMaterialExport>())
			.Where(entry => entry?.asset != null)
			.Select(entry => AssetDatabase.GetAssetPath(entry.asset))
			.Where(assetPath => !string.IsNullOrEmpty(assetPath));
	}

	private void AddMaterialAssets(IEnumerable<string> assetPaths)
	{
		var existingPaths = new HashSet<string>(materialExports.Where(entry => entry?.asset != null)
			.Select(entry => AssetDatabase.GetAssetPath(entry.asset)), StringComparer.OrdinalIgnoreCase);
		int added = 0;
		foreach (string path in assetPaths.Distinct(StringComparer.OrdinalIgnoreCase))
		{
			if (string.IsNullOrEmpty(path) || existingPaths.Contains(path)
				|| AssetDatabase.GetMainAssetTypeAtPath(path) != typeof(Material)) continue;
			Material asset = AssetDatabase.LoadAssetAtPath<Material>(path);
			if (asset == null) continue;
			Color color = asset.HasProperty("_BaseColor") ? asset.GetColor("_BaseColor")
				: asset.HasProperty("_Color") ? asset.GetColor("_Color") : Color.white;
			var entry = new ModuleMaterialExport {
				id = AssetDatabase.AssetPathToGUID(path), name = asset.name,
				color = "#" + ColorUtility.ToHtmlStringRGB(color).ToLowerInvariant(),
				assetPath = path, asset = asset
			};
			materialExports.Add(entry);
			existingPaths.Add(path);
			activeMaterial = entry;
			added++;
		}
		if (added > 0)
		{
			selectedMaterials.Clear();
			selectedMaterials.Add(activeMaterial);
			lastMaterialSelectionIndex = materialExports.IndexOf(activeMaterial);
		}
		materialEditorMessage = added > 0 ? $"Added {added} material{(added == 1 ? "" : "s")}." : "No new Material assets were selected.";
	}

	private void RemoveSelectedMaterials()
	{
		materialExports.RemoveAll(entry => selectedMaterials.Contains(entry));
		selectedMaterials.Clear();
		activeMaterial = null;
		lastMaterialSelectionIndex = -1;
		materialEditorMessage = null;
	}

	private Texture2D GetMaterialEditorThumbnail(ModuleMaterialExport entry)
	{
		if (entry?.asset == null) return Texture2D.whiteTexture;
		return AssetPreview.GetAssetPreview(entry.asset) ?? AssetPreview.GetMiniThumbnail(entry.asset) ?? Texture2D.whiteTexture;
	}

	private void SelectMaterial(ModuleMaterialExport entry, int index)
	{
		EventModifiers modifiers = Event.current.modifiers;
		if ((modifiers & (EventModifiers.Control | EventModifiers.Command)) != 0)
		{
			if (!selectedMaterials.Add(entry)) selectedMaterials.Remove(entry);
			activeMaterial = selectedMaterials.Contains(entry) ? entry : selectedMaterials.LastOrDefault();
		}
		else if ((modifiers & EventModifiers.Shift) != 0 && lastMaterialSelectionIndex >= 0)
		{
			selectedMaterials.Clear();
			for (int i = Math.Min(index, lastMaterialSelectionIndex); i <= Math.Max(index, lastMaterialSelectionIndex); i++)
				selectedMaterials.Add(materialExports[i]);
			activeMaterial = entry;
		}
		else
		{
			selectedMaterials.Clear();
			selectedMaterials.Add(entry);
			activeMaterial = entry;
		}
		lastMaterialSelectionIndex = index;
	}

	private void DrawMaterialsTab()
	{
		materialExports ??= new List<ModuleMaterialExport>();
		GUILayout.Label("MATERIALS", EditorStyles.boldLabel);
		EditorGUILayout.HelpBox("Choose several Material assets at once, or add a color-only entry. Export bundles the assets and creates thumbnails for RTE.", MessageType.Info);
		EditorGUILayout.BeginHorizontal();
		if (GUILayout.Button("Choose Materials..."))
		{
			var paths = new List<string>();
			AssetSelectorWindow.OpenWindow(paths);
			AddMaterialAssets(paths);
		}
		if (GUILayout.Button("Add Project Selection"))
			AddMaterialAssets(Selection.objects.OfType<Material>().Select(AssetDatabase.GetAssetPath));
		if (GUILayout.Button("Add Color Only"))
		{
			var entry = new ModuleMaterialExport { id = Guid.NewGuid().ToString("N"), name = "New Material" };
			materialExports.Add(entry);
			SelectMaterial(entry, materialExports.Count - 1);
			materialEditorMessage = null;
		}
		GUI.enabled = selectedMaterials.Count > 0;
		if (GUILayout.Button($"Remove Selected ({selectedMaterials.Count})")) RemoveSelectedMaterials();
		GUI.enabled = true;
		EditorGUILayout.EndHorizontal();
		if (!string.IsNullOrEmpty(materialEditorMessage)) EditorGUILayout.HelpBox(materialEditorMessage, MessageType.Info);

		EditorGUILayout.BeginHorizontal(GUILayout.ExpandWidth(true));
		DrawMaterialBrowser();
		DrawSelectedMaterialEditor();
		EditorGUILayout.EndHorizontal();
	}

	private void DrawMaterialBrowser()
	{
		EditorGUILayout.BeginVertical("box", GUILayout.Width(position.width * 0.6f));
		GUILayout.Label($"Material Assets ({materialExports.Count})", EditorStyles.boldLabel);
		if (materialExports.Count == 0)
			EditorGUILayout.HelpBox("Choose Material assets to create the module library.", MessageType.Info);
		EditorGUILayout.HelpBox("Ctrl/Cmd-click or Shift-click thumbnails to select several materials for removal.", MessageType.None);
		materialGridScroll = EditorGUILayout.BeginScrollView(materialGridScroll, GUILayout.ExpandHeight(true));
		int columns = Mathf.Max(1, Mathf.FloorToInt((position.width * 0.6f - 20f) / 86f));
		for (int index = 0; index < materialExports.Count; index++)
		{
			if (index % columns == 0) EditorGUILayout.BeginHorizontal();
			var entry = materialExports[index];
			EditorGUILayout.BeginVertical(GUILayout.Width(80f));
			Color previous = GUI.backgroundColor;
			if (selectedMaterials.Contains(entry)) GUI.backgroundColor = new Color(0.35f, 0.8f, 0.65f);
			else if (entry.asset == null && ColorUtility.TryParseHtmlString(entry.color, out Color swatch)) GUI.backgroundColor = swatch;
			if (GUILayout.Button(GetMaterialEditorThumbnail(entry), GUILayout.Width(72f), GUILayout.Height(72f))) SelectMaterial(entry, index);
			GUI.backgroundColor = previous;
			GUILayout.Label(entry.name, EditorStyles.miniLabel, GUILayout.Width(80f));
			EditorGUILayout.EndVertical();
			if (index % columns == columns - 1 || index == materialExports.Count - 1) EditorGUILayout.EndHorizontal();
		}
		EditorGUILayout.EndScrollView();
		EditorGUILayout.EndVertical();
	}

	private void DrawSelectedMaterialEditor()
	{
		EditorGUILayout.BeginVertical("box", GUILayout.ExpandWidth(true), GUILayout.ExpandHeight(true));
		if (activeMaterial == null || !materialExports.Contains(activeMaterial))
		{
			GUILayout.Label("No material selected", EditorStyles.boldLabel);
			EditorGUILayout.HelpBox("Click a thumbnail on the left to edit its name, asset, and palette color.", MessageType.Info);
			EditorGUILayout.EndVertical();
			return;
		}
		GUILayout.Label(GetMaterialEditorThumbnail(activeMaterial), GUILayout.Width(128f), GUILayout.Height(128f));
		GUILayout.Label($"EDITING: {activeMaterial.name}", EditorStyles.boldLabel);
		activeMaterial.name = EditorGUILayout.TextField("Name", activeMaterial.name);
		Material selected = (Material)EditorGUILayout.ObjectField("Unity Material", activeMaterial.asset, typeof(Material), false);
		if (selected != activeMaterial.asset)
		{
			string path = selected != null ? AssetDatabase.GetAssetPath(selected) : "";
			if (selected != null && (AssetDatabase.GetMainAssetTypeAtPath(path) != typeof(Material)
				|| materialExports.Any(entry => entry != activeMaterial && string.Equals(entry.assetPath, path, StringComparison.OrdinalIgnoreCase))))
				materialEditorMessage = "Choose a distinct .mat asset; embedded model materials cannot be exported directly.";
			else
			{
				activeMaterial.asset = selected;
				activeMaterial.assetPath = path;
				if (selected != null)
				{
					activeMaterial.id = AssetDatabase.AssetPathToGUID(path);
					activeMaterial.name = selected.name;
					Color sourceColor = selected.HasProperty("_BaseColor") ? selected.GetColor("_BaseColor")
						: selected.HasProperty("_Color") ? selected.GetColor("_Color") : Color.white;
					activeMaterial.color = "#" + ColorUtility.ToHtmlStringRGB(sourceColor).ToLowerInvariant();
				}
				materialEditorMessage = null;
			}
		}
		ColorUtility.TryParseHtmlString(activeMaterial.color, out Color currentColor);
		activeMaterial.color = "#" + ColorUtility.ToHtmlStringRGB(EditorGUILayout.ColorField("Palette Color", currentColor)).ToLowerInvariant();
		if (!string.IsNullOrEmpty(activeMaterial.assetPath))
			GUILayout.Label(activeMaterial.assetPath, EditorStyles.wordWrappedMiniLabel);
		EditorGUILayout.EndVertical();
	}
}
