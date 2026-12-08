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

	private void LoadMaterialExports(List<ModuleMaterialExport> exported)
	{
		materialExports = exported ?? new List<ModuleMaterialExport>();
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

	private void DrawMaterialsSection()
	{
		materialExports ??= new List<ModuleMaterialExport>();
		EditorGUILayout.Space();
		GUILayout.Label("MATERIALS", EditorStyles.boldLabel);
		EditorGUILayout.BeginVertical("box");
		EditorGUILayout.HelpBox("Export Unity materials as palette colors. The material asset is bundled; the palette uses its base color, not its textures or shader.", MessageType.Info);
		for (int index = 0; index < materialExports.Count; index++)
		{
			var entry = materialExports[index];
			EditorGUILayout.BeginVertical("helpbox");
			EditorGUILayout.BeginHorizontal();
			var selected = (Material)EditorGUILayout.ObjectField("Unity Material", entry.asset, typeof(Material), false);
			if (selected != entry.asset)
			{
				entry.asset = selected;
				if (selected != null)
				{
					entry.assetPath = AssetDatabase.GetAssetPath(selected);
					entry.id = AssetDatabase.AssetPathToGUID(entry.assetPath);
					entry.name = selected.name;
					Color sourceColor = selected.HasProperty("_BaseColor") ? selected.GetColor("_BaseColor")
						: selected.HasProperty("_Color") ? selected.GetColor("_Color") : Color.white;
					entry.color = "#" + ColorUtility.ToHtmlStringRGB(sourceColor).ToLowerInvariant();
				}
			}
			if (GUILayout.Button("Remove", GUILayout.Width(70f)))
			{
				materialExports.RemoveAt(index);
				EditorGUILayout.EndHorizontal();
				EditorGUILayout.EndVertical();
				index--;
				continue;
			}
			EditorGUILayout.EndHorizontal();
			entry.name = EditorGUILayout.TextField("Name", entry.name);
			ColorUtility.TryParseHtmlString(entry.color, out Color currentColor);
			entry.color = "#" + ColorUtility.ToHtmlStringRGB(EditorGUILayout.ColorField("Palette Color", currentColor)).ToLowerInvariant();
			EditorGUILayout.EndVertical();
		}
		if (GUILayout.Button("Add Material", GUILayout.Width(130f)))
			materialExports.Add(new ModuleMaterialExport { id = Guid.NewGuid().ToString("N"), name = "New Material" });
		EditorGUILayout.EndVertical();
	}
}
